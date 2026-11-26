# Cloud Workspace Firestore Security Specification

## 1. Data Invariants
1. **Strict Ownership Isolation**: Every document under `/users/{userId}` (both `/private/profile`, `/projects/{projectId}`, and `/projects/{projectId}/files/{fileId}`) is strictly readable and writable ONLY by the verified authenticated user whose `request.auth.uid == userId` and `request.auth.token.email_verified == true`.
2. **Master Gate Integrity**: A `ProjectFile` document cannot exist without an existing (or atomically committed via `existsAfter`) parent `CloudProject` whose `ownerId == request.auth.uid`.
3. **Immutable Identity & Temporal Integrity**: `uid`, `ownerId`, `projectId`, `id`, and `createdAt` are immutable after creation; `createdAt` and `updatedAt` must equal `request.time`.
4. **Optimistic Revision Monotonicity**: Updating a `CloudProject` must strictly increment `revision` by `+1` (`incoming().revision == existing().revision + 1`) to guarantee cross-device conflict detection.
5. **No Secret Storage**: OAuth client secrets and raw GitHub access tokens are never stored in Firestore documents; only non-secret display metadata (`githubConnected`, `githubLogin`, `githubOwner`, `githubRepo`, `githubBranch`, `githubBaseSha`) may be persisted.
6. **Strict Path & Payload Bounds**: Every document ID must match `^[a-zA-Z0-9_\-]+$` (`<= 128` chars), nested file paths must not contain `..`, leading `/`, or backslashes (`1..512` chars), and file `content` is bounded to `<= 400000` chars.

## 2. Adversarial "Dirty Dozen" Attack Payloads
1. Unauthenticated read/write to `/users/victim/projects/p1`.
2. Authenticated attacker with `email_verified == false` attempting profile/project creation.
3. Cross-tenant IDOR: authenticated `userB` reading or listing `/users/userA/projects`.
4. Identity spoofing on create: `userA` writing `ownerId: "userB"` inside `/users/userA/projects/p1`.
5. Shadow/ghost field injection: adding `isAdmin: true` or `githubToken: "gho_xxx"` to profile or project payloads.
6. Orphaned file write: writing `/users/userA/projects/missingProj/files/f1` when parent project does not exist.
7. Immutable field tampering: updating `ownerId`, `id`, `projectId`, or `createdAt` on an existing project/file.
8. Client timestamp forgery: sending a forged past/future `updatedAt` instead of `request.time`.
9. Revision rollback / conflict bypass: updating a `CloudProject` with `revision == existing().revision` or `revision == 1` instead of `existing().revision + 1`.
10. ID poisoning / Denial of Wallet: creating a project or file with a 1500-char document ID or invalid characters (`../evil`).
11. Path traversal in `ProjectFile.path`: sending `"../../etc/passwd"` or `"/root/secret"`.
12. Value poisoning / Denial of Wallet: sending a >400KB string in `content`, wrong primitive type for `revision`, or exceeding `maxLength` on `name` / `email` / `githubRepo`.
