# core/communication/

**Status: reserved, intentionally empty.**

The messaging layer that lets independent modules talk without importing each other. Planned responsibilities:

- Events and commands exchanged between modules.
- Request and response patterns with clear error handling.
- Transport between the core process and the desktop app.

Message types and schemas are defined in `shared/`. This directory implements how they are delivered.
