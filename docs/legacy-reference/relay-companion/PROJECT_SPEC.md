# Multi-AI Relay Companion — System Specification v0.2.0-dev

## Overview: Autonomous AI Collaboration & Development Controller
Multi-AI Relay Companion evolves from a manual discussion bridge into an intelligent **AI Collaboration and Software Development Workflow Controller**.

It orchestrates a closed-loop engineering cycle:
1. **User Idea Submission**: User inputs an initial requirement or problem statement.
2. **Multi-AI Collaborative Planning**:
   - **ChatGPT**: Architecture Lead & Task Breakdown.
   - **Gemini**: Independent Reviewer (edge cases, simplifications, feasibility).
   - **DeepSeek**: Code & Algorithmic Analyst (performance, edge cases, implementation specifics).
3. **Decision Packet Synthesis**:
   - Distills consensus, records explicit disagreements/risks, and produces a structured task plan with strict acceptance criteria.
4. **Antigravity Execution (`agy -p`)**:
   - Hands off the actionable tasks to Google Antigravity via the official `agy` CLI using structured prompt arguments and JSON output.
   - Antigravity writes code, executes tests, and produces diagnostic reports.
5. **Evidence Collection & Automated Review Loop**:
   - Captures actual terminal exit codes, test runner reports, and git diffs.
   - ChatGPT reviews the **real execution evidence** against the agreed acceptance criteria.
   - If defects or failing tests exist, a targeted corrective task is dispatched back to Antigravity.
   - Once all acceptance criteria pass with verified evidence, the milestone is marked complete.
   - Safety guardrails include a maximum retry limit and a human-in-the-loop approval checkpoint.

---

## Supported Providers & Roles
| Provider | Role | Key Responsibility | Interface Mechanism |
|---|---|---|---|
| **ChatGPT** | Lead Architect & Reviewer | System decomposition, planning, final evidence review | Web session / OpenAI API bridge |
| **Gemini** | Feasibility & Design Reviewer | UX, architectural alternatives, safety checks | Web session / Gemini API bridge |
| **DeepSeek** | Code & Algorithm Specialist | Code logic validation, performance, test design | Web session / DeepSeek API bridge |
| **Google Antigravity** | Execution & Tool Agent | Code writing, test execution, terminal commands | `agy -p` CLI command / JSON bridge |

---

## State Machine & Workflow Pipeline
```
[ 1. Idea Input ]
       │
       ▼
[ 2. Multi-AI Debate ] ◄── (ChatGPT ↔ Gemini ↔ DeepSeek)
       │
       ▼
[ 3. Decision Packet Synthesis ]
       │
       ▼
[ 4. Antigravity Execution (agy -p) ] ◄──┐
       │                                 │
       ▼                                 │ (Corrective task if failed)
[ 5. Evidence Collection ]               │
       │                                 │
       ▼                                 │
[ 6. AI Review (ChatGPT) ] ──────────────┘
       │
       ▼ (All tests pass & criteria met)
[ 7. Verified Completion ]
```

---

## Decision Packet Schema
A structured object containing:
- `title`: Short project or feature title.
- `summary`: High-level summary of the user problem and solution.
- `agreedDecisions`: List of confirmed technical and architectural decisions.
- `unresolvedItems`: Explicit list of ambiguities, trade-offs, or open questions.
- `tasks`: Array of specific tasks with target files, descriptions, and verification commands.
- `acceptanceCriteria`: Specific, measurable conditions (e.g. `npm test exits 0`, `no lint errors`).

---

## Execution Evidence Schema
- `timestamp`: Execution ISO timestamp.
- `command`: Command executed by Antigravity (e.g., `agy -p "..." --json` or test runner).
- `exitCode`: Process exit code (0 for success).
- `stdout`: Standard output logs.
- `stderr`: Standard error logs.
- `changedFiles`: List of created or modified files.
- `testPassed`: Boolean flag indicating whether tests passed.

---

## Review & Feedback Loop Guardrails
1. **Evidence-Based Evaluation**: Verbal claims like "it works" are rejected unless backed by test command logs, exit codes, and file diffs.
2. **Retry Ceiling**: Configurable maximum attempts (default: 3 iterations) before escalating to the user.
3. **Human-in-the-loop Interventions**: At any point, the user can pause the loop, edit the Decision Packet, or inject steering notes.
4. **Local-First & TOS Compliant**: All state is held in local storage; CLI execution uses the official Google Antigravity `agy` command.
