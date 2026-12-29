# A2UI Labs Samples

This directory hosts runnable samples, prototypes, and integration experiments exploring new A2UI use cases, client platforms, and agent workflows.

## Sample Structure

Each sample is organized in its own sub-folder with a dedicated `README.md` containing:

- **Overview**: Description of what the sample demonstrates and which A2UI protocol features it uses.
- **Prerequisites**: Required SDKs, API keys, or tools.
- **Running the Sample**: Step-by-step commands to build, run, and test.

## Guidelines

- Keep samples focused on demonstrating specific integrations or developer patterns.
- Follow the repository code quality, license header, and formatting conventions.

## Available Samples

- [`a2ui-kanban`](./a2ui-kanban/): Kanban board MCP App inside an A2UI v1.0 surface, with a Python A2A agent and a Lit chat host built on `@a2ui/catalog-mcp`.
- [`a2ui-over-mcp-filesystem`](./a2ui-over-mcp-filesystem/): Filesystem browser driven by a static A2UI v1.0 payload that calls the reference filesystem MCP server through `@a2ui/catalog-mcp`.
- [`card-dealer`](./card-dealer/): Standalone prose upgrader demo showing how a decision model upgrades plain-text chat replies into A2UI v1.0 cards without changing the agent's prompt.
- [`compose-big-bento`](./compose-big-bento/): Android app for the Jetpack Compose A2UI renderer, with a Gemini model as the agent.
- [`decision-playground`](./decision-playground/): Python agent and Lit client for the A2UI decision cascade, tool pointer binding and submit-time RPC predicates, with an inspector that shows each decision batch and the A2UI v1.0 messages it produces.
- [`flutter-starter`](./flutter-starter/): Starter project for building A2UI client applications with Flutter.
- [`typeahead`](./typeahead/): Typing-speed A2UI v1.0 surface assembly driven by decision models, with live trace, server-side RPC validation, pruned-catalog fallback, and voice input.
- [`typescript-starter`](./typescript-starter/): Starter project for building A2UI client applications with TypeScript and Node.js.
- [`yjs-a2ui`](./yjs-a2ui/): Experimental real-time collaboration sample where multiple users and an AI agent can co-edit an A2UI interface simultaneously, powered by an Angular frontend and a Go (`ygo`) backend, using Yjs CRDT.
