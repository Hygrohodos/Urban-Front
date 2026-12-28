# Urban Front — instructions for Claude Code

Urban Front is a game project. Coding requests arrive as `@claude` comments, usually on Issue #1 (the permanent Build Queue) or on an open pull request.

## How to work

- Always work on a feature branch. Never commit directly to `main`.
- Open a pull request for the change, or update the existing pull request if the request is a follow-up on one.
- Never force-push `main`.
- Do not merge pull requests. Leave merging to Justin.
- Keep changes clean, tested, and well-documented.
- Every pull request description must include a short summary of what changed and how to playtest it.

## Scope

- Implement the spec in the `@claude` comment. If the spec is ambiguous, make the smallest reasonable choice and say what you assumed in the pull request description.
- Do not change `.github/workflows/` unless the spec explicitly asks for it.
