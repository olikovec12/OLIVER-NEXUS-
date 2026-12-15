# database/

**Status: reserved, intentionally empty.**

Local database definitions: schema, migrations and seed data.

- Definitions are tracked in git.
- Actual database files (`*.sqlite`, `*.db`) are ignored by git.
- Code that reads and writes the database lives in `modules/storage/`, not here.
- The database engine has not been chosen yet.
