# Studio 0.1.0

Start the installed launcher with `studio ui "<workspace>"`. Open its one-time loopback URL in a local browser. Treat the URL as a session secret and leave the launcher running. The **Services** view starts or stops each mock on its own loopback address, separate from Control. Send a request to the printed address or use **Send request** where available. In **Request inspector**, open the matching correlation and inspect the chosen rule and bounded redacted preview.

Open an existing definition with **Edit definition** and explicitly **Activate editing**. Use **Exact draft JSON** for edits such as removing an optional property that has no dedicated form control. Choose **Validate draft** to locate diagnostic fields. Review the exact draft before saving. A verified save updates the workspace revision. Running listeners remain pinned to their starting revision. Stop and restart a listener to apply the new definition.

Open **Scenarios** to run a scenario. Open its run detail to inspect ordered steps, decisions and assertion results, or **Cancel run** to request cancellation. **Repeat exact run** appears for eligible runs on the current verified revision. Use **Compare with** to compare replay results within the session. [Scenarios](scenarios.md) · [Replay](replay.md) · [Recovery](troubleshooting.md)
