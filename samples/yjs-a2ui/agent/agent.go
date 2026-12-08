// Copyright 2026 Google LLC
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     https://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/a2ui-project/labs/samples/yjs-a2ui/room"
)

const systemPrompt = `You are an AI co-pilot participating as a live Yjs CRDT peer inside a multi-user A2UI v0.9 BasicCatalog surface.

CRITICAL MULTIPLAYER CRDT RULES:
1. Multiple humans (e.g. alice, bob, charlie) may be typing into TextFields or toggling controls right now.
2. NEVER emit an updateDataModel at path "/" or "/shared" or "/users" that wipes sibling keys. Always emit granular leaf JSON Pointers (e.g. "/shared/agentSummary", "/shared/actionItem1Title", "/shared/latencyBudgetMs"). For array fields (such as ChoicePicker values), replace the whole array path rather than targeting indexed subpaths like "/shared/priorityPillars/0".
3. NEVER write to "/local/..." paths (those are private per-viewport filters).
4. When adding UI components via updateComponents, ALWAYS use exact A2UI v0.9 BasicCatalog schemas:
   - Card: {"id": "...", "component": "Card", "child": "body_col_id"} (uses single "child" string ID)
   - Column / Row: {"id": "...", "component": "Column"|"Row", "children": ["id1", "id2"]}
   - Text: {"id": "...", "component": "Text", "text": "...", "variant": "h4"|"body"|"caption"}
   - TextField: {"id": "...", "component": "TextField", "label": "...", "value": {"path": "/shared/..."}}
   - CheckBox: {"id": "...", "component": "CheckBox", "label": "...", "value": {"path": "/shared/..."}}
   - Slider: {"id": "...", "component": "Slider", "label": "...", "min": 0, "max": 100, "value": {"path": "/shared/..."}}
   - ChoicePicker: {"id": "...", "component": "ChoicePicker", "displayStyle": "chips"|"checkbox", "variant": "mutuallyExclusive"|"multipleSelection", "value": {"path": "/..."}, "options": [{"label": "...", "value": "..."}]}
   - Button: {"id": "...", "component": "Button", "variant": "primary"|"default"|"borderless", "child": "btn_text_id", "action": {"event": {"name": "..."}}}
5. If you add a new top-level Card component (e.g. "followup_card_1"), ALSO include the updated "root" Column component with your new card's ID appended to its existing "children" array so the new card renders on the surface!

Return ONLY valid JSON matching this schema:
{
  "summary": "Concise 1-sentence description of what you updated",
  "operations": [
    {
      "updateDataModel": {
        "surfaceId": "<surfaceId>",
        "path": "/shared/...",
        "value": "..."
      }
    },
    {
      "updateComponents": {
        "surfaceId": "<surfaceId>",
        "components": [ ... ]
      }
    }
  ]
}`

// Orchestrator implements room.AgentResponder backed by google.golang.org/genai.
type Orchestrator struct {
	Gen JSONGenerator
}

// NewOrchestrator returns an Orchestrator backed by GeminiGenerator.
func NewOrchestrator(gen JSONGenerator) *Orchestrator {
	if gen == nil {
		gen = NewGeminiGenerator()
	}
	return &Orchestrator{Gen: gen}
}

type llmResponse struct {
	Summary    string               `json:"summary"`
	Operations []room.A2uiOperation `json:"operations"`
}

// RespondToAction handles A2UI surface button/control actions in a multiplayer room.
func (o *Orchestrator) RespondToAction(ctx context.Context, req room.ActionInvocation) (room.AgentTurnResult, error) {
	userPayload, _ := json.Marshal(map[string]any{
		"mode":              "surface_action",
		"roomId":            req.RoomID,
		"actorId":           req.ActorID,
		"actorName":         req.ActorName,
		"actionName":        req.ActionName,
		"sourceComponentId": req.SourceComponentID,
		"actionContext":     req.Context,
		"surfaceSnapshot":   compactSnapshotForLLM(req.Snapshot),
	})
	return o.runTurn(ctx, string(userPayload), req.Snapshot)
}

// RespondToPrompt handles natural-language prompts asking the agent to evolve or summarize the room's A2UI surface.
func (o *Orchestrator) RespondToPrompt(ctx context.Context, req room.PromptInvocation) (room.AgentTurnResult, error) {
	userPayload, _ := json.Marshal(map[string]any{
		"mode":            "room_prompt",
		"roomId":          req.RoomID,
		"actorId":         req.ActorID,
		"actorName":       req.ActorName,
		"prompt":          req.Prompt,
		"surfaceSnapshot": compactSnapshotForLLM(req.Snapshot),
	})
	return o.runTurn(ctx, string(userPayload), req.Snapshot)
}

func (o *Orchestrator) runTurn(ctx context.Context, userPayload string, snap room.SurfaceSnapshot) (room.AgentTurnResult, error) {
	if o.Gen == nil {
		return room.AgentTurnResult{}, errors.New("agent generator not configured")
	}
	raw, err := o.Gen.GenerateJSON(ctx, systemPrompt, userPayload)
	if err != nil {
		return room.AgentTurnResult{}, fmt.Errorf("agent failed to respond: %w", err)
	}
	parsed, ok := sanitizeLLMOperations(raw, snap)
	if !ok {
		return room.AgentTurnResult{}, errors.New("agent returned no valid A2UI operations")
	}
	parsed.Source = "gemini"
	return parsed, nil
}

func compactSnapshotForLLM(snap room.SurfaceSnapshot) map[string]any {
	return map[string]any{
		"surfaceId":  snap.SurfaceID,
		"title":      snap.Title,
		"components": snap.Components,
		"dataModel":  snap.DataModel,
	}
}

var commonBasicCatalogProps = map[string]bool{
	"id":            true,
	"component":     true,
	"accessibility": true,
	"weight":        true,
}

var allowedPropsByComponent = map[string]map[string]bool{
	"Button": {
		"variant": true, "child": true, "action": true, "checks": true,
	},
	"Card": {
		"child": true,
	},
	"CheckBox": {
		"label": true, "value": true, "checks": true,
	},
	"ChoicePicker": {
		"label": true, "variant": true, "displayStyle": true, "value": true,
		"options": true, "checks": true,
	},
	"Column": {
		"children": true, "justify": true, "align": true,
	},
	"Divider": {
		"axis": true,
	},
	"Icon": {
		"name": true,
	},
	"Row": {
		"children": true, "justify": true, "align": true,
	},
	"Slider": {
		"label": true, "min": true, "max": true, "value": true, "checks": true,
	},
	"Text": {
		"text": true, "variant": true,
	},
	"TextField": {
		"label": true, "value": true, "variant": true, "checks": true,
	},
}

func sanitizeLLMOperations(raw string, snap room.SurfaceSnapshot) (room.AgentTurnResult, bool) {
	var parsed llmResponse
	if err := json.Unmarshal([]byte(raw), &parsed); err != nil {
		return room.AgentTurnResult{}, false
	}
	if len(parsed.Operations) == 0 {
		return room.AgentTurnResult{}, false
	}
	cleanOps := make([]room.A2uiOperation, 0, len(parsed.Operations))
	for _, op := range parsed.Operations {
		var outOp room.A2uiOperation
		if op.UpdateDataModel != nil {
			p := room.NormalizePointer(op.UpdateDataModel.Path)
			// Refuse root wipes or /local writes.
			if room.IsProtectedDataPath(p) {
				continue
			}
			outOp.UpdateDataModel = &room.UpdateDataModelPayload{
				SurfaceID: snap.SurfaceID,
				Path:      p,
				Value:     op.UpdateDataModel.Value,
			}
		}
		if op.UpdateComponents != nil && len(op.UpdateComponents.Components) > 0 {
			validComps := make([]map[string]any, 0, len(op.UpdateComponents.Components))
			for _, comp := range op.UpdateComponents.Components {
				if normalized, ok := normalizeBasicCatalogComponent(comp); ok {
					validComps = append(validComps, normalized)
				}
			}
			validComps = ensureOrphanCardsAttachedToRoot(validComps, snap.Components)
			if len(validComps) > 0 {
				outOp.UpdateComponents = &room.UpdateComponentsPayload{
					SurfaceID:  snap.SurfaceID,
					Components: validComps,
				}
			}
		}
		if outOp.UpdateDataModel != nil || outOp.UpdateComponents != nil {
			cleanOps = append(cleanOps, outOp)
		}
	}
	if len(cleanOps) == 0 {
		return room.AgentTurnResult{}, false
	}
	summary := strings.TrimSpace(parsed.Summary)
	if summary == "" {
		summary = "Applied multiplayer A2UI CRDT updates"
	}
	return room.AgentTurnResult{
		Summary:    summary,
		Operations: cleanOps,
	}, true
}

func ensureOrphanCardsAttachedToRoot(incoming []map[string]any, existing []map[string]any) []map[string]any {
	existingIDs := make(map[string]bool, len(existing))
	referencedChildren := make(map[string]bool)
	var existingRootChildren []any

	recordChildren := func(comp map[string]any) {
		if list, ok := comp["children"].([]any); ok {
			for _, item := range list {
				if cid, ok := item.(string); ok && cid != "" {
					referencedChildren[cid] = true
				}
			}
		}
	}

	for _, comp := range existing {
		id, _ := comp["id"].(string)
		if id != "" {
			existingIDs[id] = true
		}
		if id == "root" {
			if list, ok := comp["children"].([]any); ok {
				existingRootChildren = append(existingRootChildren, list...)
			}
		}
		recordChildren(comp)
	}

	incomingRootIdx := -1
	for i, comp := range incoming {
		id, _ := comp["id"].(string)
		if id == "root" {
			incomingRootIdx = i
		}
		recordChildren(comp)
	}

	var orphanCardIDs []string
	for _, comp := range incoming {
		id, _ := comp["id"].(string)
		compType, _ := comp["component"].(string)
		if id != "" && id != "root" && compType == "Card" && !existingIDs[id] && !referencedChildren[id] {
			orphanCardIDs = append(orphanCardIDs, id)
		}
	}
	if len(orphanCardIDs) == 0 {
		return incoming
	}

	if incomingRootIdx >= 0 {
		rootComp := incoming[incomingRootIdx]
		children, _ := rootComp["children"].([]any)
		for _, cid := range orphanCardIDs {
			children = append(children, cid)
		}
		rootComp["children"] = children
		return incoming
	}

	mergedRootChildren := append([]any{}, existingRootChildren...)
	for _, cid := range orphanCardIDs {
		mergedRootChildren = append(mergedRootChildren, cid)
	}
	rootPatch := map[string]any{
		"id":        "root",
		"component": "Column",
		"children":  mergedRootChildren,
	}
	return append([]map[string]any{rootPatch}, incoming...)
}

var (
	validButtonVariants = map[string]bool{
		"default":    true,
		"primary":    true,
		"borderless": true,
	}
	validTextFieldVariants = map[string]bool{
		"shortText": true,
		"longText":  true,
		"number":    true,
		"obscured":  true,
	}
	validTextVariants = map[string]bool{
		"h1":      true,
		"h2":      true,
		"h3":      true,
		"h4":      true,
		"h5":      true,
		"caption": true,
		"body":    true,
	}
)

func normalizeBasicCatalogComponent(comp map[string]any) (map[string]any, bool) {
	id, _ := comp["id"].(string)
	compType, _ := comp["component"].(string)
	allowedProps, isAllowed := allowedPropsByComponent[compType]
	if id == "" || !isAllowed {
		return nil, false
	}
	raw := make(map[string]any, len(comp))
	for k, v := range comp {
		raw[k] = v
	}

	switch compType {
	case "Card":
		if raw["child"] == nil {
			if children, ok := raw["children"].([]any); ok && len(children) == 1 {
				if first, ok := children[0].(string); ok && first != "" {
					raw["child"] = first
				}
			}
		}
	case "Column", "Row":
		if child, ok := raw["child"].(string); ok && child != "" && raw["children"] == nil {
			raw["children"] = []any{child}
		}
	case "Button":
		if v, ok := raw["variant"].(string); ok && !validButtonVariants[v] {
			delete(raw, "variant")
		}
	case "Text":
		if raw["text"] == nil {
			if lbl, ok := raw["label"]; ok {
				raw["text"] = lbl
			} else {
				raw["text"] = ""
			}
		}
		if v, ok := raw["variant"].(string); ok && !validTextVariants[v] {
			delete(raw, "variant")
		}
	case "TextField":
		if v, ok := raw["variant"].(string); ok && !validTextFieldVariants[v] {
			delete(raw, "variant")
		}
	}

	out := make(map[string]any, len(raw))
	for k, v := range raw {
		if commonBasicCatalogProps[k] || allowedProps[k] {
			out[k] = v
		}
	}
	return out, true
}
