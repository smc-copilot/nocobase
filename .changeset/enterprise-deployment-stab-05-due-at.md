---
'@nocobase/app-plugin-enterprise-deployment': patch
---

Claim due outbox and deployment rows by nextAttemptAt so a backlog of future retries cannot fill the batch and starve work that is ready.
