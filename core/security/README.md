# core/security/

**Status: reserved, intentionally empty.**

Security primitives for the platform. Planned responsibilities:

- A permission model describing what each module and connector may do.
- Safe storage and retrieval of secrets such as API keys and tokens.
- Validation of messages and data crossing module boundaries.

Secrets are never committed to the repository. See `.gitignore`.
