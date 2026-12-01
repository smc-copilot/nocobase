---
'@nocobase/app-plugin-identity-hub': patch
---

Reject a release when the only attestation evidence is a verified flag or an uploader self-report. Production-like admission now requires a trust policy allowlist for the issuer, repository, workflow, and ref.
