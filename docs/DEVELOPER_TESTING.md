# External Developer Testing Plan

This plan describes how to validate Schema Cast with **five external developers** who did not build the project.

> **Note:** Automated tests in `packages/core/tests/` and `packages/cli/tests/` verify compiler, generator, and CLI behavior programmatically, but they do **not** replace real human usability testing.

---

## 1. Recruiting Five External Testers

Recruit 5 developers across different backend/full-stack profiles:
1. **TypeScript + Zod API developer** (Express/Fastify/Next.js)
2. **MongoDB / Mongoose backend developer**
3. **PostgreSQL / SQL-first backend developer**
4. **OpenAPI / JSON Schema practitioner**
5. **Junior or mid-level full-stack developer** (unfamiliar with Schema Cast)

Channels: GitHub Discussions, TypeScript/Node Discord servers, local developer meetups, or peer engineering teams.

---

## 2. Five-Minute Tasks (One per Tester)

| Tester | Assigned Task | Target Outcome |
|---|---|---|
| **Tester 1 (TS/Zod)** | Follow `README.md` Quick Start and run `--targets ts,zod` on `examples/auth/auth_user.schema.json`. | Compiles generated `.types.ts` and validates sample payload with `.zod.ts`. |
| **Tester 2 (Mongoose)** | Generate `.model.ts` for `examples/ecommerce` and inspect `ProductSchema` + `Category` `ObjectId` ref. | Confirms Mongoose schema options, indexes, and `ref` match expectations. |
| **Tester 3 (PostgreSQL)** | Generate `.sql` for `examples/blog` and execute `user.sql` -> `post.sql` -> `comment.sql` in Postgres. | Confirms `CREATE TABLE`, `PRIMARY KEY`, and `FOREIGN KEY ... ON DELETE CASCADE` run cleanly. |
| **Tester 4 (JSON Schema)** | Author a new `.schema.json` with `#/$defs/...` and an intentional error (e.g., `oneOf` or bad `$ref`). | Evaluates error clarity and JSON Schema Draft 2020-12 ergonomics. |
| **Tester 5 (Fresh Onboarding)** | Clone repo on a clean machine, run `npm install && npm run build && npm test`, and run `watch` mode. | Measures time-to-first-output and identifies friction in docs or CLI flags. |

---

## 3. Evaluation Questions

1. **Installation & Setup:** How long did it take from `git clone` (or `npm install`) to your first generated file? Did any step fail?
2. **Documentation:** Were `README.md` and `docs/` accurate? Where did you have to read source code to understand something?
3. **CLI & Errors:** Were `--input`, `--out`, `--all`, and `--targets` intuitive? When something failed, did the error message tell you how to fix it?
4. **Generated Outputs:** Would you commit the generated TypeScript, Zod, Mongoose, or PostgreSQL output into a real project? Why or why not?
5. **Adoption:** What single missing feature or annoyance would stop you from using Schema Cast on a real project?

---

## 4. Feedback Template

```markdown
### Tester Profile
- Role / Primary Stack:
- OS & Node.js Version:

### Task Completed
- Time to first generated output:
- Blockers encountered:

### Output Quality Rating (1–5)
- TypeScript:
- Zod:
- Mongoose:
- PostgreSQL:

### Error Message & Docs Feedback
- Confusing messages or doc gaps:

### Top 1–2 Requested Improvements
1.
2.
```

---

## 5. Issue Priority System

| Priority | Definition | Action |
|---|---|---|
| **P0 (Blocker)** | Crash, wrong generated code/SQL, data loss, or broken install/build. | Fix before next release. |
| **P1 (High Friction)** | Confusing error message, missing doc step, or common schema pattern failing. | Fix in current sprint. |
| **P2 (Enhancement)** | Nice-to-have feature request (e.g., new generator target or format). | Triage into backlog. |
