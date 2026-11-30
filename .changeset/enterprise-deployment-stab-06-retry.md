---
'@nocobase/app-plugin-enterprise-deployment': patch
'@nocobase/app-template-smc-control': patch
---

Retrying a confirmed safe failure keeps that attempt failed and queues a new one. An unknown result is reconciled instead of retried.
