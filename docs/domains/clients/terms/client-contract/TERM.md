---
description: A client contract identifies a versioned public interface and describes the events and queries that a host offers.
---

# Client contract

## Near terms

| Term | Role |
| --- | --- |
| `ClientContract` | Portable metadata that an application can inspect. |
| `ClientDefinition` | Trusted host code that validates inputs and projects data. |
| Client | Application object that reads and interacts with the exposed interface. |

## Use

Match both identifier and version before selecting a renderer.
Treat public event schemas as descriptions, not authorization.
