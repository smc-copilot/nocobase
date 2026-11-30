---
'@nocobase/app-plugin-enterprise-deployment': patch
---

Reject a rollback unless its source is a succeeded deployment of the same release application with a re-checkable artifact and a declared migration, and record the source and current deployment on the operation.
