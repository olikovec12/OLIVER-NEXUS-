# tests/

Automated tests that cover the whole repository.

- `structure.test.ts` checks that the required directories and their README files exist.

Run from the repository root:

```
npm run check      # typecheck and tests
npm run typecheck  # TypeScript only
npm test           # tests only
```

Tests use the built-in Node.js test runner (`node:test`), so no test framework dependency is needed yet. Module-specific tests can later live next to the module they cover; `tests/` holds cross-cutting and integration tests.
