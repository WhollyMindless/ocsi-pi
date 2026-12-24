# Native integration checks

Run `npm ci` and `npm run test:native` with Node 24.15.0, Bun 1.4.4 and
registry access. Each scenario gets a fresh project, home and memory store.
The model runs on loopback with scripted replies.

- `install.test.mjs` reads the first shell block in the README. The pinned
  CLI installs the published adapter and a fresh CLI process must offer
  `memory_recall` to the model. This check needs the public registry.
- `shutdown.test.mjs` loads the **checkout** into the pinned SDK under Bun.
  It checks that disposal waits for an answered request to persist and
  that an unanswered request is cancelled with a timeout receipt.
  To check the store and evidence with the same parser as the engine, the
  test runner reads the pinned engine's internal source files. Recheck
  these test-only paths on engine upgrades.
- `child.test.mjs` tests the watchdog independently. Each child reports
  the phase, elapsed time and exit status. A timeout also names the limit
  and includes the child's output, even if it already printed PASS.
  After exit, inherited pipes have a separate five-second drain limit.

To run without registry downloads after setup, use
`node --test --test-concurrency=1 native/child.test.mjs native/shutdown.test.mjs`.

The [original shutdown scenarios](https://github.com/abogartz/opencode-self-improvement/tree/3d48b1dac0cd03d00b1be1b1f02bb34dbe9a49a0/integration/pi)
and session setup were adapted from the engine
under the [MIT license](LICENSE).
