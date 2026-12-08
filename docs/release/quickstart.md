# First checkout run in 0.1.0

Start after [installing the verified package](installation.md). Set aside up to five minutes for this first run.

1. Copy the entire `node_modules/api-scenario-studio/examples/checkout` directory from the installation prefix into a user-owned workspace folder. Use the same relative structure inside the copy.
2. Invoke the installed shim against the copy. In the example, `studio` stands for the platform shim under your installation prefix.
3. Check stdout for status `passed`, ordered HTTP statuses 200, 503 and 200, and four passing assertions. The command exits 0 and closes its loopback listeners.

```sh
studio run "<checkout-copy>" --scenario checkout-recovery
```

Open the same copy with `studio ui "<checkout-copy>"`. Open the printed one-time URL locally. Use **Services** to start Catalog and Payments, or **Scenarios** to run checkout recovery without starting interactive listeners first. [Studio guide](studio.md) · [CLI reference](cli.md)
