---
'@nocobase/app-plugin-releases': patch
'@nocobase/app-plugin-enterprise-deployment': patch
'@nocobase/app-plugin-identity-hub': patch
---

Stop a requester from approving their own deployment, and require a current admission decision for the attempt before a managed deploy runs, including the first deploy of a pending binding.
