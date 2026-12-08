# Troubleshooting 0.1.0

| Symptom | Action |
|---|---|
| Unsupported Node.js | Check the version and path of the executable used by the shim. See the [internal runtime and installer guidance](installation.md). |
| Invalid workspace or validation failure | Open the directory containing `studio.json`. Follow validation diagnostics to the referenced document or field. Preserve incomplete input while correcting it. |
| Listener cannot bind | Stop the owning process or use an eligible port in the existing definition. Port 0 delegates assignment to the OS. Restart the listener after verifying the changed revision. |
| Dirty draft or stale revision | Keep the draft, refresh to load current bytes, review Current and Draft and reapply intended edits explicitly. Revalidate before issuing a new save. |
| Unknown save outcome or lost response | Check the receipt when available. Preserve the draft, refresh and compare exact current bytes. Matching current content alone cannot establish that the earlier attempt succeeded. |
| Workspace directory replaced | Stop the launcher, select the intended root again and launch a fresh session to reauthorize it. |
| Run missing or replay unavailable | History can expire or be evicted. Check revision and replay eligibility. A new run can use the original inputs when you have a verified copy matching them. |
| Listener or run still active | Use **Stop listener** or **Cancel run** and wait for settlement. Press Ctrl+C in the owning launcher terminal to close the local session and its resources. |

## Recover interrupted workspace ownership

Retain the draft and stop all cooperating launchers and writers. Back up the current definitions, coordination marker, candidate stages and available receipts before any recovery action. Use read-only verification and compare the true current state with prior verified bytes. Never promote an uncertain stage, delete by a broad pattern or infer save success from the current revision. Under the documented operator procedure, move aside only an exact identified marker after confirming the workspace is quiescent and its ownership is understood. Preserve ambiguous evidence and keep writes disabled while ownership is uncertain. Reopen and reauthorize the intended root, then explicitly reapply a retained draft when the workspace has been verified. [Authoritative recovery procedure](https://github.com/joghyrt/api-scenario-studio/blob/56b8eec742a557e124f82b44a2cc744bdd8b1f3d/docs/21-revision-coordination.md#manual-recovery-for-v01)
