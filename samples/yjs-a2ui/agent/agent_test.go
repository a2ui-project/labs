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
	"errors"
	"testing"

	"github.com/a2ui-project/labs/samples/yjs-a2ui/room"
)

type fakeGenerator struct {
	reply string
	err   error
}

func (f fakeGenerator) GenerateJSON(_ context.Context, _, _ string) (string, error) {
	return f.reply, f.err
}

func TestRespondToActionReturnsErrorWhenGeneratorUnavailable(t *testing.T) {
	ctx := context.Background()
	mgr, err := room.NewManager(ctx, nil)
	if err != nil {
		t.Fatalf("NewManager() error = %v", err)
	}
	defer func() { _ = mgr.Shutdown(ctx) }()

	snap, err := mgr.Snapshot(ctx, "arch-tradeoff")
	if err != nil {
		t.Fatalf("Snapshot() error = %v", err)
	}

	orch := NewOrchestrator(fakeGenerator{err: errors.New("offline")})
	res, err := orch.RespondToAction(ctx, room.ActionInvocation{
		RoomID:     "arch-tradeoff",
		ActorID:    "alice",
		ActorName:  "Alice",
		ActionName: "synthesize_consensus",
		Snapshot:   snap,
	})
	if err == nil {
		t.Fatalf("RespondToAction() expected error when generator fails, got %+v", res)
	}
	if len(res.Operations) != 0 {
		t.Fatalf("expected 0 fallback operations on error, got %+v", res.Operations)
	}
}

func TestSanitizeLLMOperationsRejectsRootWipesAndValidatesBasicCatalog(t *testing.T) {
	snap := room.SurfaceSnapshot{SurfaceID: "arch_tradeoff_surface"}
	raw := `{
		"summary": "Added card and updated summary",
		"operations": [
			{"updateDataModel": {"surfaceId": "arch_tradeoff_surface", "path": "/", "value": {}}},
			{"updateDataModel": {"surfaceId": "arch_tradeoff_surface", "path": "/local/sectionFilter", "value": "votes"}},
			{"updateDataModel": {"surfaceId": "arch_tradeoff_surface", "path": "/shared/agentSummary", "value": "Clean leaf write"}},
			{"updateComponents": {"surfaceId": "arch_tradeoff_surface", "components": [
				{"id": "c1", "component": "Card", "child": "t1"},
				{"id": "t1", "component": "Text", "text": "Hello", "variant": "body"}
			]}}
		]
	}`

	res, ok := sanitizeLLMOperations(raw, snap)
	if !ok {
		t.Fatalf("sanitizeLLMOperations() returned ok=false")
	}
	if len(res.Operations) != 2 {
		t.Fatalf("len(Operations) = %d, want 2 (root and /local writes filtered)", len(res.Operations))
	}
	comps := res.Operations[1].UpdateComponents.Components
	if len(comps) != 2 {
		t.Fatalf("expected [c1 t1], got %+v", comps)
	}
	if comps[0]["child"] != "t1" {
		t.Fatalf("Card child = %v, want t1", comps[0]["child"])
	}
	if comps[1]["variant"] != "body" {
		t.Fatalf("Text variant = %v, want body", comps[1]["variant"])
	}
}

func TestRespondToPromptAppendsValidCollaborativeCardIntoYDoc(t *testing.T) {
	ctx := context.Background()
	reply := `{
		"summary": "Added security signoff checklist card",
		"operations": [
			{"updateComponents": {"surfaceId": "arch_tradeoff_surface", "components": [
				{"id": "sec_card", "component": "Card", "child": "sec_col"},
				{"id": "sec_col", "component": "Column", "children": ["sec_check"]},
				{"id": "sec_check", "component": "CheckBox", "label": "Security signoff", "value": {"path": "/shared/secSignoff"}}
			]}},
			{"updateDataModel": {"surfaceId": "arch_tradeoff_surface", "path": "/shared/secSignoff", "value": false}}
		]
	}`
	orch := NewOrchestrator(fakeGenerator{reply: reply})
	mgr, err := room.NewManager(ctx, orch)
	if err != nil {
		t.Fatalf("NewManager() error = %v", err)
	}
	defer func() { _ = mgr.Shutdown(ctx) }()

	snapBefore, err := mgr.Snapshot(ctx, "arch-tradeoff")
	if err != nil {
		t.Fatalf("Snapshot() error = %v", err)
	}
	res, err := orch.RespondToPrompt(ctx, room.PromptInvocation{
		RoomID:    "arch-tradeoff",
		ActorID:   "bob",
		ActorName: "Bob",
		Prompt:    "Add a security signoff checklist card",
		Snapshot:  snapBefore,
	})
	if err != nil {
		t.Fatalf("RespondToPrompt() error = %v", err)
	}
	snapAfter, err := mgr.ApplyOperations(ctx, "arch-tradeoff", res.Operations, snapBefore.DataModel)
	if err != nil {
		t.Fatalf("ApplyOperations() error = %v", err)
	}
	if len(snapAfter.Components) <= len(snapBefore.Components) {
		t.Fatalf("expected new components appended, before=%d after=%d", len(snapBefore.Components), len(snapAfter.Components))
	}
}

func TestSanitizeLLMOperationsStripsStrictUnknownProps(t *testing.T) {
	snap := room.SurfaceSnapshot{
		SurfaceID: "arch_tradeoff_surface",
		Components: []map[string]any{
			{"id": "root", "component": "Column", "children": []any{"existing_banner"}},
		},
	}
	raw := `{
		"summary": "Added strict-validated card",
		"operations": [
			{"updateComponents": {"surfaceId": "arch_tradeoff_surface", "components": [
				{"id": "orphan_card", "component": "Card", "description": "hallucinated_prop", "child": "slider_1"},
				{"id": "btn_1", "component": "Button", "child": "btn_1_text", "variant": "primary", "extraKey": 42, "action": {"event": {"name": "escalate"}}},
				{"id": "slider_1", "component": "Slider", "min": 0, "max": 100, "helperText": "not_in_slider_schema", "value": {"path": "/shared/riskScore"}}
			]}}
		]
	}`

	res, ok := sanitizeLLMOperations(raw, snap)
	if !ok {
		t.Fatalf("sanitizeLLMOperations() returned ok=false")
	}
	comps := res.Operations[0].UpdateComponents.Components
	if len(comps) != 3 {
		t.Fatalf("len(Components) = %d, want 3", len(comps))
	}
	if _, hasDesc := comps[0]["description"]; hasDesc {
		t.Errorf("Card kept disallowed strict property 'description': %+v", comps[0])
	}
	if comps[1]["child"] != "btn_1_text" {
		t.Errorf("Button child = %v, want btn_1_text", comps[1]["child"])
	}
	if comps[1]["variant"] != "primary" {
		t.Errorf("Button variant = %v, want primary", comps[1]["variant"])
	}
	if _, hasExtra := comps[1]["extraKey"]; hasExtra {
		t.Errorf("Button kept unknown property 'extraKey': %+v", comps[1])
	}
	if _, hasHelper := comps[2]["helperText"]; hasHelper {
		t.Errorf("Slider kept unknown property 'helperText': %+v", comps[2])
	}
}

func TestSanitizeLLMOperationsNormalizesProtectedPathsAndV09Variants(t *testing.T) {
	snap := room.SurfaceSnapshot{SurfaceID: "arch_tradeoff_surface"}
	raw := `{
		"summary": "Validate v0.9 fields and pointer normalization",
		"operations": [
			{"updateDataModel": {"surfaceId": "arch_tradeoff_surface", "path": "/shared/", "value": null}},
			{"updateDataModel": {"surfaceId": "arch_tradeoff_surface", "path": "shared", "value": "wipe"}},
			{"updateDataModel": {"surfaceId": "arch_tradeoff_surface", "path": "shared/", "value": "wipe"}},
			{"updateDataModel": {"surfaceId": "arch_tradeoff_surface", "path": "//shared", "value": "wipe"}},
			{"updateDataModel": {"surfaceId": "arch_tradeoff_surface", "path": "/users/", "value": null}},
			{"updateDataModel": {"surfaceId": "arch_tradeoff_surface", "path": "/me/vote", "value": ["yjs_crdt"]}},
			{"updateDataModel": {"surfaceId": "arch_tradeoff_surface", "path": "///", "value": null}},
			{"updateDataModel": {"surfaceId": "arch_tradeoff_surface", "path": "local/sectionFilter", "value": "votes"}},
			{"updateComponents": {"surfaceId": "arch_tradeoff_surface", "components": [
				{"id": "c1", "component": "Card", "children": ["tf1"], "catalogId": "bad", "metadata": {}, "visible": true},
				{"id": "c_empty", "component": "Card"},
				{"id": "tf1", "component": "TextField", "label": "Notes", "variant": "longText", "validationRegexp": "^[a-z]+$", "value": {"path": "/shared/notes"}},
				{"id": "tf_bad", "component": "TextField", "label": "Bad", "variant": "outlined", "value": {"path": "/shared/bad"}},
				{"id": "btn_borderless", "component": "Button", "variant": "borderless", "child": "t1", "action": {"event": {"name": "go"}}},
				{"id": "btn_bad", "component": "Button", "variant": "toggle", "child": "t1", "action": {"event": {"name": "go"}}},
				{"id": "btn_no_action", "component": "Button", "child": "t1"},
				{"id": "cp1", "component": "ChoicePicker", "variant": "bogus", "displayStyle": "bogus", "filterable": true, "value": {"path": "/shared/tags"}, "options": []},
				{"id": "div1", "component": "Divider", "axis": "diagonal"},
				{"id": "t1", "component": "Text", "text": "Go", "variant": "invalid"}
			]}}
		]
	}`

	res, ok := sanitizeLLMOperations(raw, snap)
	if !ok {
		t.Fatalf("sanitizeLLMOperations() returned ok=false")
	}
	if len(res.Operations) != 1 || res.Operations[0].UpdateComponents == nil {
		t.Fatalf("expected only UpdateComponents op after filtering protected paths, got %+v", res.Operations)
	}
	byID := make(map[string]map[string]any)
	for _, c := range res.Operations[0].UpdateComponents.Components {
		byID[c["id"].(string)] = c
	}
	if byID["c1"]["child"] != "tf1" {
		t.Errorf("Card child = %v, want tf1", byID["c1"]["child"])
	}
	if _, exists := byID["c_empty"]; exists {
		t.Errorf("expected childless Card to be rejected")
	}
	if _, exists := byID["btn_no_action"]; exists {
		t.Errorf("expected actionless Button to be rejected")
	}
	for _, legacy := range []string{"catalogId", "metadata", "visible", "children"} {
		if _, exists := byID["c1"][legacy]; exists {
			t.Errorf("Card retained legacy property %q: %+v", legacy, byID["c1"])
		}
	}
	if byID["tf1"]["variant"] != "longText" || byID["tf1"]["validationRegexp"] != "^[a-z]+$" {
		t.Errorf("TextField props = %+v, want variant=longText and validationRegexp", byID["tf1"])
	}
	if _, exists := byID["tf_bad"]["variant"]; exists {
		t.Errorf("TextField retained invalid variant: %+v", byID["tf_bad"])
	}
	if byID["btn_borderless"]["variant"] != "borderless" {
		t.Errorf("Button variant = %v, want borderless", byID["btn_borderless"]["variant"])
	}
	if _, exists := byID["btn_bad"]["variant"]; exists {
		t.Errorf("Button retained invalid variant: %+v", byID["btn_bad"])
	}
	if byID["cp1"]["filterable"] != true {
		t.Errorf("ChoicePicker lost filterable: %+v", byID["cp1"])
	}
	if _, exists := byID["cp1"]["variant"]; exists {
		t.Errorf("ChoicePicker retained invalid variant: %+v", byID["cp1"])
	}
	if _, exists := byID["cp1"]["displayStyle"]; exists {
		t.Errorf("ChoicePicker retained invalid displayStyle: %+v", byID["cp1"])
	}
	if _, exists := byID["div1"]["axis"]; exists {
		t.Errorf("Divider retained invalid axis: %+v", byID["div1"])
	}
	if _, exists := byID["t1"]["variant"]; exists {
		t.Errorf("Text retained invalid variant: %+v", byID["t1"])
	}
}
