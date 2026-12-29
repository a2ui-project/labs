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

package room

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	gws "github.com/gorilla/websocket"
	"github.com/reearth/ygo/crdt"
	ygsync "github.com/reearth/ygo/sync"
)

type stubAgent struct{}

func (stubAgent) RespondToAction(_ context.Context, req ActionInvocation) (AgentTurnResult, error) {
	return AgentTurnResult{
		Summary: "Synthesized consensus for " + req.ActionName,
		Source:  "stub",
		Operations: []A2uiOperation{
			{
				UpdateDataModel: &UpdateDataModelPayload{
					SurfaceID: req.Snapshot.SurfaceID,
					Path:      "/shared/agentSummary",
					Value:     "Consensus updated by " + req.ActorID,
				},
			},
		},
	}, nil
}

func (stubAgent) RespondToPrompt(_ context.Context, req PromptInvocation) (AgentTurnResult, error) {
	return AgentTurnResult{
		Summary: "Applied prompt: " + req.Prompt,
		Source:  "stub",
		Operations: []A2uiOperation{
			{
				UpdateDataModel: &UpdateDataModelPayload{
					SurfaceID: req.Snapshot.SurfaceID,
					Path:      "/shared/agentSummary",
					Value:     "Prompt result: " + req.Prompt,
				},
			},
		},
	}, nil
}

func TestBuiltInRoomsSeedAndClassifyTextFieldsAsYText(t *testing.T) {
	ctx := context.Background()
	mgr, err := NewManager(ctx, stubAgent{})
	if err != nil {
		t.Fatalf("NewManager() error = %v", err)
	}
	defer func() { _ = mgr.Shutdown(ctx) }()

	rooms := mgr.ListRooms()
	if len(rooms) != 3 {
		t.Fatalf("len(ListRooms()) = %d, want 3", len(rooms))
	}

	snap, err := mgr.Snapshot(ctx, "arch-tradeoff")
	if err != nil {
		t.Fatalf("Snapshot(arch-tradeoff) error = %v", err)
	}
	if snap.SurfaceID != "arch_tradeoff_surface" {
		t.Fatalf("SurfaceID = %q, want arch_tradeoff_surface", snap.SurfaceID)
	}
	if len(snap.Components) == 0 || snap.Components[0]["id"] != "root" {
		t.Fatalf("expected root first in Components, got %+v", snap.Components)
	}

	typesByPath := make(map[string]string, len(snap.CrdtFields))
	for _, f := range snap.CrdtFields {
		typesByPath[f.Path] = f.CrdtType
	}
	// TextField-bound paths must use Y.Text.
	if typesByPath["/shared/proposalSummary"] != "Y.Text" {
		t.Errorf("/shared/proposalSummary CRDT type = %q, want Y.Text", typesByPath["/shared/proposalSummary"])
	}
	if typesByPath["/shared/openRisks"] != "Y.Text" {
		t.Errorf("/shared/openRisks CRDT type = %q, want Y.Text", typesByPath["/shared/openRisks"])
	}
	// ChoicePicker array path must use Y.Array, and numeric slider must stay LWW in Y.Map!
	if typesByPath["/users/alice/vote"] != "Y.Array" {
		t.Errorf("/users/alice/vote CRDT type = %q, want Y.Array", typesByPath["/users/alice/vote"])
	}
	if typesByPath["/users/alice/rationale"] != "Y.Text" {
		t.Errorf("/users/alice/rationale CRDT type = %q, want Y.Text", typesByPath["/users/alice/rationale"])
	}
	if typesByPath["/shared/latencyBudgetMs"] != "Y.Map(LWW)" {
		t.Errorf("/shared/latencyBudgetMs CRDT type = %q, want Y.Map(LWW)", typesByPath["/shared/latencyBudgetMs"])
	}
	if typesByPath["/shared/priorityPillars"] != "Y.Array" {
		t.Errorf("/shared/priorityPillars CRDT type = %q, want Y.Array", typesByPath["/shared/priorityPillars"])
	}
}

func TestBuiltInAndCustomSeedsIncludeAllFourPersonas(t *testing.T) {
	seeds := BuiltInRoomSeeds()
	seeds["custom-1"] = CustomBlankRoomSeed("custom-1", "Custom Room", "Custom desc")
	wantUsers := []string{"alice", "bob", "charlie", "diana"}
	for roomID, seed := range seeds {
		users, ok := seed.DataModel["users"].(map[string]any)
		if !ok {
			t.Fatalf("room %q missing /users map", roomID)
		}
		for _, actor := range wantUsers {
			if _, exists := users[actor]; !exists {
				t.Errorf("room %q missing persona %q in /users", roomID, actor)
			}
		}
	}
}

func TestComputeUTF16TextDiffPreservesSurrogatePairs(t *testing.T) {
	oldStr := "Hello 🚀 world!"
	newStr := "Hello 🚀 multiplayer world!"
	idx, delLen, ins := ComputeUTF16TextDiff(oldStr, newStr)
	// "Hello " (6) + "🚀" (2 UTF-16 code units) + " " (1) = 9 UTF-16 code units.
	if idx != 9 || delLen != 0 || ins != "multiplayer " {
		t.Fatalf("ComputeUTF16TextDiff() = (%d, %d, %q), want (9, 0, %q)", idx, delLen, ins, "multiplayer ")
	}
}

func TestApplyOperationsPreservesConcurrentPeerEditsOverWebSocket(t *testing.T) {
	ctx := context.Background()
	mgr, err := NewManager(ctx, stubAgent{})
	if err != nil {
		t.Fatalf("NewManager() error = %v", err)
	}
	defer func() { _ = mgr.Shutdown(ctx) }()

	mux := http.NewServeMux()
	mgr.RegisterRoutes(mux, nil)
	ts := httptest.NewServer(mux)
	defer ts.Close()

	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws/rooms/arch-tradeoff"
	connA, _, err := gws.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("Dial peer A error = %v", err)
	}
	defer connA.Close()

	connB, _, err := gws.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("Dial peer B error = %v", err)
	}
	defer connB.Close()

	docA := syncPeerHandshake(t, connA, 101)
	docB := syncPeerHandshake(t, connB, 202)

	// Peer A appends to /shared/proposalSummary (Y.Text) and updates /users/alice/vote.
	var updateFromA []byte
	unsubA := docA.OnUpdate(func(u []byte, _ any) {
		updateFromA = u
	})
	sharedA, _ := docA.GetMap("data").Get("shared")
	summaryA := sharedA.(*crdt.YMap).Get
	rawSummaryA, _ := summaryA("proposalSummary")
	yTextA := rawSummaryA.(*crdt.YText)
	curLenA := yTextA.Len()
	usersA, _ := docA.GetMap("data").Get("users")
	aliceMapA, _ := usersA.(*crdt.YMap).Get("alice")
	docA.Transact(func(txn *crdt.Transaction) {
		yTextA.Insert(txn, curLenA, " [Alice]", nil)
		aliceMapA.(*crdt.YMap).Set(txn, "vote", "hybrid_crdt_rpc")
	})
	unsubA()

	// Peer B concurrently prepends "[Bob] " to /shared/proposalSummary (Y.Text) BEFORE receiving A's update!
	var updateFromB []byte
	unsubB := docB.OnUpdate(func(u []byte, _ any) {
		updateFromB = u
	})
	sharedB, _ := docB.GetMap("data").Get("shared")
	rawSummaryB, _ := sharedB.(*crdt.YMap).Get("proposalSummary")
	yTextB := rawSummaryB.(*crdt.YText)
	usersB, _ := docB.GetMap("data").Get("users")
	bobMapB, _ := usersB.(*crdt.YMap).Get("bob")
	docB.Transact(func(txn *crdt.Transaction) {
		yTextB.Insert(txn, 0, "[Bob] ", nil)
		bobMapB.(*crdt.YMap).Set(txn, "vote", "yjs_crdt")
	})
	unsubB()

	sendYjsUpdateFrame(t, connA, updateFromA)
	sendYjsUpdateFrame(t, connB, updateFromB)

	// Wait briefly for server to integrate both WebSocket frames, then trigger an HTTP Agent action!
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		snap, err := mgr.Snapshot(ctx, "arch-tradeoff")
		if err == nil {
			shared, _ := snap.DataModel["shared"].(map[string]any)
			gotSummary, _ := shared["proposalSummary"].(string)
			if strings.HasPrefix(gotSummary, "[Bob] ") && strings.HasSuffix(gotSummary, " [Alice]") {
				break
			}
		}
		time.Sleep(15 * time.Millisecond)
	}

	// Now invoke POST /api/rooms/arch-tradeoff/action and verify the agent's leaf update preserves BOTH peers' edits!
	actionBody, _ := json.Marshal(map[string]any{
		"actorId":    "alice",
		"actorName":  "Alice",
		"actionName": "synthesize_consensus",
	})
	resp, err := http.Post(ts.URL+"/api/rooms/arch-tradeoff/action", "application/json", bytes.NewReader(actionBody))
	if err != nil {
		t.Fatalf("POST action error = %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("POST action status = %d, want 200", resp.StatusCode)
	}

	snap, err := mgr.Snapshot(ctx, "arch-tradeoff")
	if err != nil {
		t.Fatalf("Snapshot() error = %v", err)
	}
	shared := snap.DataModel["shared"].(map[string]any)
	mergedSummary := shared["proposalSummary"].(string)
	if !strings.HasPrefix(mergedSummary, "[Bob] ") || !strings.HasSuffix(mergedSummary, " [Alice]") {
		t.Fatalf("merged proposalSummary = %q, want both [Bob] prefix and [Alice] suffix preserved", mergedSummary)
	}
	if got := shared["agentSummary"].(string); got != "Consensus updated by alice" {
		t.Fatalf("agentSummary = %q, want %q", got, "Consensus updated by alice")
	}
	users := snap.DataModel["users"].(map[string]any)
	if got := users["alice"].(map[string]any)["vote"]; got != "hybrid_crdt_rpc" {
		t.Fatalf("alice vote = %v, want hybrid_crdt_rpc", got)
	}
	if got := users["bob"].(map[string]any)["vote"]; got != "yjs_crdt" {
		t.Fatalf("bob vote = %v, want yjs_crdt", got)
	}
}

func syncPeerHandshake(t *testing.T, conn *gws.Conn, clientID crdt.ClientID) *crdt.Doc {
	t.Helper()
	doc := crdt.New(crdt.WithClientID(clientID))
	step1 := append([]byte{0}, ygsync.EncodeSyncStep1(doc)...)
	if err := conn.WriteMessage(gws.BinaryMessage, step1); err != nil {
		t.Fatalf("WriteMessage SyncStep1: %v", err)
	}
	_ = conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	for doc.GetMap("meta").Entries()["surfaceId"] == nil {
		_, frame, err := conn.ReadMessage()
		if err != nil {
			t.Fatalf("ReadMessage during handshake: %v", err)
		}
		if len(frame) < 2 || frame[0] != 0 {
			continue
		}
		replySync, err := ygsync.ApplySyncMessage(doc, frame[1:], "server")
		if err != nil {
			t.Fatalf("ApplySyncMessage: %v", err)
		}
		if len(replySync) > 0 {
			_ = conn.WriteMessage(gws.BinaryMessage, append([]byte{0}, replySync...))
		}
	}
	_ = conn.SetReadDeadline(time.Time{})
	return doc
}

func sendYjsUpdateFrame(t *testing.T, conn *gws.Conn, update []byte) {
	t.Helper()
	frame := append([]byte{0}, ygsync.EncodeUpdate(update)...)
	if err := conn.WriteMessage(gws.BinaryMessage, frame); err != nil {
		t.Fatalf("WriteMessage update: %v", err)
	}
}

type failingPromptAgent struct {
	stubAgent
}

func (failingPromptAgent) RespondToPrompt(_ context.Context, _ PromptInvocation) (AgentTurnResult, error) {
	return AgentTurnResult{}, errors.New("missing GEMINI_API_KEY")
}

func TestNormalizePointer(t *testing.T) {
	cases := map[string]string{
		"":                    "/",
		"/":                   "/",
		"///":                 "/",
		"shared":              "/shared",
		"shared/":             "/shared",
		"/shared/":            "/shared",
		"local/sectionFilter": "/local/sectionFilter",
	}
	for in, want := range cases {
		if got := NormalizePointer(in); got != want {
			t.Errorf("NormalizePointer(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestApplyOperationsOrderingAndValidation(t *testing.T) {
	ctx := context.Background()
	mgr, err := NewManager(ctx, stubAgent{})
	if err != nil {
		t.Fatalf("NewManager() error = %v", err)
	}
	defer func() { _ = mgr.Shutdown(ctx) }()

	// updateDataModel before updateComponents must still create Y.Text for the new TextField.
	snap, err := mgr.ApplyOperations(ctx, "arch-tradeoff", []A2uiOperation{
		{
			UpdateDataModel: &UpdateDataModelPayload{
				SurfaceID: "arch_tradeoff_surface",
				Path:      "/shared/newNote",
				Value:     "Hello CRDT",
			},
		},
		{
			UpdateComponents: &UpdateComponentsPayload{
				SurfaceID: "arch_tradeoff_surface",
				Components: []map[string]any{
					{"id": "new_note", "component": "TextField", "label": "New Note", "value": map[string]any{"path": "/shared/newNote"}},
				},
			},
		},
	}, nil)
	if err != nil {
		t.Fatalf("ApplyOperations() error = %v", err)
	}
	foundYText := false
	for _, f := range snap.CrdtFields {
		if f.Path == "/shared/newNote" && f.CrdtType == "Y.Text" {
			foundYText = true
		}
	}
	if !foundYText {
		t.Fatalf("expected /shared/newNote to be stored as Y.Text, got fields %+v", snap.CrdtFields)
	}

	// Invalid op later in the batch must fail before applying earlier ops or overwriting non-maps.
	for _, badPath := range []string{
		"/shared/",
		"shared/",
		"//shared",
		"/users",
		"/me/vote",
		"/shared/prototype",
		"/shared/priorityPillars/0",
		"/shared/proposalSummary/text",
		"/shared/latencyBudgetMs/nested",
	} {
		_, err = mgr.ApplyOperations(ctx, "arch-tradeoff", []A2uiOperation{
			{UpdateDataModel: &UpdateDataModelPayload{SurfaceID: "arch_tradeoff_surface", Path: "/shared/shouldNotCommit", Value: badPath}},
			{UpdateDataModel: &UpdateDataModelPayload{SurfaceID: "arch_tradeoff_surface", Path: badPath, Value: "boom"}},
		}, nil)
		if err == nil {
			t.Errorf("ApplyOperations(%q) expected error, got nil", badPath)
		}
	}
	// Nested forbidden or empty keys in a value map must fail before committing earlier ops.
	for _, badVal := range []any{
		map[string]any{"ok": 1, "prototype": "x"},
		map[string]any{"": "empty-key"},
	} {
		_, err = mgr.ApplyOperations(ctx, "arch-tradeoff", []A2uiOperation{
			{UpdateDataModel: &UpdateDataModelPayload{SurfaceID: "arch_tradeoff_surface", Path: "/shared/shouldNotCommit", Value: "nested"}},
			{UpdateDataModel: &UpdateDataModelPayload{SurfaceID: "arch_tradeoff_surface", Path: "/shared/metaObj", Value: badVal}},
		}, nil)
		if err == nil {
			t.Errorf("ApplyOperations(nested %+v) expected error, got nil", badVal)
		}
	}
	after, err := mgr.Snapshot(ctx, "arch-tradeoff")
	if err != nil {
		t.Fatalf("Snapshot() error = %v", err)
	}
	shared := after.DataModel["shared"].(map[string]any)
	if _, leaked := shared["shouldNotCommit"]; leaked {
		t.Fatalf("partial batch committed despite validation error: %v", shared["shouldNotCommit"])
	}
	if _, ok := shared["priorityPillars"].([]any); !ok {
		t.Fatalf("priorityPillars overwritten with non-slice %T", shared["priorityPillars"])
	}
	if _, ok := shared["proposalSummary"].(string); !ok {
		t.Fatalf("proposalSummary overwritten with non-string %T", shared["proposalSummary"])
	}
}

func TestRoomCreationConflictPromptWarningAndHTTPGuards(t *testing.T) {
	ctx := context.Background()
	mgr, err := NewManager(ctx, failingPromptAgent{})
	if err != nil {
		t.Fatalf("NewManager() error = %v", err)
	}
	defer func() { _ = mgr.Shutdown(ctx) }()

	mux := http.NewServeMux()
	mgr.RegisterRoutes(mux, nil)
	ts := httptest.NewServer(mux)
	defer ts.Close()

	// Reject non-JSON Content-Type.
	resp, err := http.Post(ts.URL+"/api/rooms", "text/plain", strings.NewReader(`{"title":"Text Room"}`))
	if err != nil {
		t.Fatalf("POST text/plain error = %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnsupportedMediaType {
		t.Fatalf("POST text/plain status = %d, want 415", resp.StatusCode)
	}

	// Reject duplicate slug with 409 Conflict.
	resp, err = http.Post(ts.URL+"/api/rooms", "application/json", strings.NewReader(`{"title":"Launch Signoff"}`))
	if err != nil {
		t.Fatalf("POST duplicate room error = %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusConflict {
		t.Fatalf("POST duplicate room status = %d, want 409", resp.StatusCode)
	}

	// Surface initialPrompt failures via promptWarning in the 201 payload.
	resp, err = http.Post(ts.URL+"/api/rooms", "application/json", strings.NewReader(`{"title":"Fresh Room","initialPrompt":"Add a checklist"}`))
	if err != nil {
		t.Fatalf("POST fresh room error = %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("POST fresh room status = %d, want 201", resp.StatusCode)
	}
	var created struct {
		PromptWarning string `json:"promptWarning"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&created); err != nil {
		t.Fatalf("decode create response: %v", err)
	}
	if !strings.Contains(created.PromptWarning, "missing GEMINI_API_KEY") {
		t.Fatalf("promptWarning = %q, want missing GEMINI_API_KEY", created.PromptWarning)
	}

	// Reject unregistered rooms and cross-origin WebSocket upgrades.
	wsBase := "ws" + strings.TrimPrefix(ts.URL, "http")
	_, wsResp, err := gws.DefaultDialer.Dial(wsBase+"/ws/rooms/unregistered-room", nil)
	if err == nil {
		t.Fatalf("expected unregistered room WebSocket dial to fail")
	}
	if wsResp == nil || wsResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("unregistered room WS status = %v, want 401", wsResp)
	}
	headers := http.Header{"Origin": []string{"https://evil.example"}}
	_, wsResp, err = gws.DefaultDialer.Dial(wsBase+"/ws/rooms/arch-tradeoff", headers)
	if err == nil {
		t.Fatalf("expected cross-origin WebSocket dial to fail")
	}
	if wsResp == nil || wsResp.StatusCode != http.StatusForbidden {
		t.Fatalf("cross-origin WS status = %v, want 403", wsResp)
	}
}

func TestConcurrentServerOperationsAreRaceFree(t *testing.T) {
	ctx := context.Background()
	mgr, err := NewManager(ctx, stubAgent{})
	if err != nil {
		t.Fatalf("NewManager() error = %v", err)
	}
	defer func() { _ = mgr.Shutdown(ctx) }()

	var wg sync.WaitGroup
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < 10; j++ {
				if _, err := mgr.Snapshot(ctx, "arch-tradeoff"); err != nil {
					t.Errorf("Snapshot() error = %v", err)
				}
				if _, err := mgr.ApplyOperations(ctx, "arch-tradeoff", []A2uiOperation{
					{UpdateDataModel: &UpdateDataModelPayload{SurfaceID: "arch_tradeoff_surface", Path: "/shared/agentSummary", Value: "concurrent"}},
				}, nil); err != nil {
					t.Errorf("ApplyOperations() error = %v", err)
				}
			}
		}()
	}
	wg.Add(1)
	go func() {
		defer wg.Done()
		for j := 0; j < 5; j++ {
			if _, err := mgr.ResetRoom(ctx, "arch-tradeoff", "alice", "Alice"); err != nil {
				t.Errorf("ResetRoom() error = %v", err)
			}
		}
	}()
	wg.Wait()
}

func TestOrphanCardAttachmentPreservesLiveRootAndIgnoresChildRefs(t *testing.T) {
	ctx := context.Background()
	mgr, err := NewManager(ctx, stubAgent{})
	if err != nil {
		t.Fatalf("NewManager() error = %v", err)
	}
	defer func() { _ = mgr.Shutdown(ctx) }()

	// Two UpdateComponents ops in one turn + nested Card via "child" must attach only true orphans.
	snap1, err := mgr.ApplyOperations(ctx, "arch-tradeoff", []A2uiOperation{
		{
			UpdateComponents: &UpdateComponentsPayload{
				SurfaceID: "arch_tradeoff_surface",
				Components: []map[string]any{
					{"id": "card_a", "component": "Card", "child": "nested_card"},
					{"id": "nested_card", "component": "Card", "child": "nested_text"},
					{"id": "nested_text", "component": "Text", "text": "Nested"},
				},
			},
		},
		{
			UpdateComponents: &UpdateComponentsPayload{
				SurfaceID: "arch_tradeoff_surface",
				Components: []map[string]any{
					{"id": "card_b", "component": "Card", "child": "b_text"},
					{"id": "b_text", "component": "Text", "text": "Second"},
				},
			},
		},
	}, nil)
	if err != nil {
		t.Fatalf("ApplyOperations(turn 1) error = %v", err)
	}

	// Second turn emitting a stale root without card_a/card_b must preserve live root children.
	snap2, err := mgr.ApplyOperations(ctx, "arch-tradeoff", []A2uiOperation{
		{
			UpdateComponents: &UpdateComponentsPayload{
				SurfaceID: "arch_tradeoff_surface",
				Components: []map[string]any{
					{"id": "root", "component": "Column", "children": []any{"shared_spec_card", "card_c"}},
					{"id": "card_c", "component": "Card", "child": "c_text"},
					{"id": "c_text", "component": "Text", "text": "Third"},
				},
			},
		},
	}, nil)
	if err != nil {
		t.Fatalf("ApplyOperations(turn 2) error = %v", err)
	}
	_ = snap1
	var rootChildren []any
	for _, c := range snap2.Components {
		if c["id"] == "root" {
			rootChildren, _ = c["children"].([]any)
		}
	}
	has := make(map[string]int)
	for _, item := range rootChildren {
		if s, ok := item.(string); ok {
			has[s]++
		}
	}
	for _, want := range []string{"shared_spec_card", "my_vote_card", "agent_synthesis_card", "card_a", "card_b", "card_c"} {
		if has[want] != 1 {
			t.Errorf("root children count for %q = %d, want 1 (all=%v)", want, has[want], rootChildren)
		}
	}
	if has["nested_card"] != 0 {
		t.Errorf("nested_card referenced via 'child' was wrongly duplicated into root: %v", rootChildren)
	}
}

func TestThreeWayYTextMergePreservesConcurrentPeerEdits(t *testing.T) {
	ctx := context.Background()
	mgr, err := NewManager(ctx, stubAgent{})
	if err != nil {
		t.Fatalf("NewManager() error = %v", err)
	}
	defer func() { _ = mgr.Shutdown(ctx) }()

	// Seed a known base string.
	baseSnap, err := mgr.ApplyOperations(ctx, "arch-tradeoff", []A2uiOperation{
		{UpdateDataModel: &UpdateDataModelPayload{SurfaceID: "arch_tradeoff_surface", Path: "/shared/proposalSummary", Value: "A B C"}},
	}, nil)
	if err != nil {
		t.Fatalf("seed proposalSummary error = %v", err)
	}

	// Simulate human typing appending " [Alice]" while agent RPC is in flight.
	if _, err := mgr.ApplyOperations(ctx, "arch-tradeoff", []A2uiOperation{
		{UpdateDataModel: &UpdateDataModelPayload{SurfaceID: "arch_tradeoff_surface", Path: "/shared/proposalSummary", Value: "A B C [Alice]"}},
	}, nil); err != nil {
		t.Fatalf("human append error = %v", err)
	}

	// Agent edits "B" -> "X" based on baseSnap ("A B C"): Alice's suffix must survive.
	afterEdit, err := mgr.ApplyOperations(ctx, "arch-tradeoff", []A2uiOperation{
		{UpdateDataModel: &UpdateDataModelPayload{SurfaceID: "arch_tradeoff_surface", Path: "/shared/proposalSummary", Value: "A X C"}},
	}, baseSnap.DataModel)
	if err != nil {
		t.Fatalf("agent 3-way edit error = %v", err)
	}
	got := afterEdit.DataModel["shared"].(map[string]any)["proposalSummary"].(string)
	if got != "A X C [Alice]" {
		t.Fatalf("proposalSummary = %q, want %q", got, "A X C [Alice]")
	}

	// Agent echoing base string unchanged must no-op and preserve live edits.
	afterEcho, err := mgr.ApplyOperations(ctx, "arch-tradeoff", []A2uiOperation{
		{UpdateDataModel: &UpdateDataModelPayload{SurfaceID: "arch_tradeoff_surface", Path: "/shared/proposalSummary", Value: "A B C"}},
	}, baseSnap.DataModel)
	if err != nil {
		t.Fatalf("agent echo error = %v", err)
	}
	if echoed := afterEcho.DataModel["shared"].(map[string]any)["proposalSummary"].(string); echoed != "A X C [Alice]" {
		t.Fatalf("proposalSummary after echo = %q, want %q", echoed, "A X C [Alice]")
	}
}

func TestUnknownRoomDoesNotLeakMutexOrCreateRoom(t *testing.T) {
	ctx := context.Background()
	mgr, err := NewManager(ctx, stubAgent{})
	if err != nil {
		t.Fatalf("NewManager() error = %v", err)
	}
	defer func() { _ = mgr.Shutdown(ctx) }()

	beforeLocks := len(mgr.roomLocks)
	if _, err := mgr.Snapshot(ctx, "nonexistent-room"); err == nil {
		t.Fatalf("Snapshot(nonexistent-room) expected error")
	}
	if _, err := mgr.ApplyOperations(ctx, "nonexistent-room", []A2uiOperation{
		{UpdateDataModel: &UpdateDataModelPayload{SurfaceID: "x", Path: "/shared/a", Value: "1"}},
	}, nil); err == nil {
		t.Fatalf("ApplyOperations(nonexistent-room) expected error")
	}
	if len(mgr.roomLocks) != beforeLocks {
		t.Fatalf("roomLocks grew from %d to %d for unknown room", beforeLocks, len(mgr.roomLocks))
	}
	if mgr.ws.GetDoc("nonexistent-room") != nil {
		t.Fatalf("unknown room unexpectedly created in ygo server")
	}
}

func TestGoInPlaceYArrayReconciliationAndSingleSelectAtomicReplace(t *testing.T) {
	ctx := context.Background()
	mgr, err := NewManager(ctx, stubAgent{})
	if err != nil {
		t.Fatalf("NewManager() error = %v", err)
	}
	defer func() { _ = mgr.Shutdown(ctx) }()

	doc := mgr.ws.GetDoc("arch-tradeoff")
	sharedRaw, _ := doc.GetMap(rootDataKey).Get("shared")
	pillarsBefore, _ := sharedRaw.(*crdt.YMap).Get("priorityPillars")
	arrBefore := pillarsBefore.(*crdt.YArray)

	if _, err := mgr.ApplyOperations(ctx, "arch-tradeoff", []A2uiOperation{
		{UpdateDataModel: &UpdateDataModelPayload{
			SurfaceID: "arch_tradeoff_surface",
			Path:      "/shared/priorityPillars",
			Value:     []any{"low_latency", "offline_merge"},
		}},
	}, nil); err != nil {
		t.Fatalf("ApplyOperations(priorityPillars) error = %v", err)
	}
	pillarsAfter, _ := sharedRaw.(*crdt.YMap).Get("priorityPillars")
	if pillarsAfter != arrBefore {
		t.Fatalf("expected multi-select Y.Array to be mutated in place, got replaced instance")
	}
	gotPillars := arrBefore.ToSlice()
	if len(gotPillars) != 2 || gotPillars[0] != "low_latency" || gotPillars[1] != "offline_merge" {
		t.Fatalf("priorityPillars = %v, want [low_latency offline_merge]", gotPillars)
	}

	// Single-select ChoicePicker (/users/alice/vote) replaces the Y.Array atomically.
	usersRaw, _ := doc.GetMap(rootDataKey).Get("users")
	aliceRaw, _ := usersRaw.(*crdt.YMap).Get("alice")
	voteBefore, _ := aliceRaw.(*crdt.YMap).Get("vote")
	if _, err := mgr.ApplyOperations(ctx, "arch-tradeoff", []A2uiOperation{
		{UpdateDataModel: &UpdateDataModelPayload{
			SurfaceID: "arch_tradeoff_surface",
			Path:      "/users/alice/vote",
			Value:     []any{"server_rpc"},
		}},
	}, nil); err != nil {
		t.Fatalf("ApplyOperations(vote) error = %v", err)
	}
	voteAfter, _ := aliceRaw.(*crdt.YMap).Get("vote")
	if voteAfter == voteBefore {
		t.Fatalf("expected single-select ChoicePicker Y.Array to be atomically replaced")
	}
	gotVote := voteAfter.(*crdt.YArray).ToSlice()
	if len(gotVote) != 1 || gotVote[0] != "server_rpc" {
		t.Fatalf("alice vote = %v, want [server_rpc]", gotVote)
	}
}
