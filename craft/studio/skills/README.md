# Skills for coding agents

Two skills in the [Agent Skills](https://agentskills.io/specification)
`SKILL.md` format:

| Skill                                                     | What it teaches                                                                                       |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| [`craft-studio`](craft-studio/SKILL.md)                   | The loop with the `craft-studio` CLI: init, edit, check, render, look at the PNGs, iterate.           |
| [`craft-template-author`](craft-template-author/SKILL.md) | The Craft language and the core building blocks, project files, and the mistakes the checker catches. |

Copy them to where your agent loads skills, for example for Claude Code:

```sh
mkdir -p .claude/skills && cp -r <labs>/craft/studio/skills/craft-* .claude/skills/
```

For other agents, copy the two directories to their skills or rules
location, or point your `AGENTS.md` at the two `SKILL.md` files.

The template-author skill is tested (`test/skills_test.dart`): every
`craft` example in it checks clean, and `craft-studio init` writes its
first example.
