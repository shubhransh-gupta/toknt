# Tokn't Context-Efficiency & Minimalism Rules

1. **Graph first**: Call `toknt_map` before running broad `grep`/`find` loops to locate symbols, files, and dependents.
2. **Recall on demand**: When Tokn't replaces duplicate/large content with `[UNCHANGED FILE]` or `toknt://...`, only call `toknt_recall` if you actually need the full unedited bytes.
3. **Minimalism ladder (YAGNI)**:
   - Reuse existing utilities/types before creating new files or wrapper abstractions.
   - Prefer standard-library and native platform APIs over new dependencies.
   - Keep code edits minimal and responses concise (omit filler recap).
   - Never trim input validation, auth/trust boundaries, error handling, or accessibility.
