# Contributing to Aries

Aries is a specification first. Every change to the standard goes through a public, written proposal before any implementation changes.

## How the specification changes

Spec changes follow an RFC process built on [OpenSpec](https://github.com/Fission-AI/OpenSpec).

1. **Propose.** Open a change under `openspec/changes/<change-name>/` with `openspec new change "<change-name>"`. A change contains:
   - `proposal.md`: why the change is needed and what it affects.
   - `design.md`: the decisions, the alternatives considered and the risks.
   - `specs/<capability>/spec.md`: the requirements, written as testable scenarios.
   - `tasks.md`: the work needed to land it.
2. **Validate.** Run `openspec validate <change-name> --strict`. Pull requests that fail validation are not reviewed.
3. **Review in public.** Open a pull request with the change. Reviewers check that every core requirement holds for all reference genres (see below) and that no requirement turns a derived metric into an event.
4. **Implement.** Once the proposal is accepted, the tasks are implemented in the same or follow-up pull requests.
5. **Release.** The change is archived with `openspec archive <change-name>`, which merges its requirements into `openspec/specs/`. The release is recorded in `CHANGELOG.md`, listing every breaking change.

The first example of this process is [`aries-event-spec-v0-1`](openspec/changes/aries-event-spec-v0-1/), which introduced the event envelope, the core events and the extensibility rules.

## Rules for core changes

- **Genre check.** A core primitive or required property must make sense for every reference genre: match-3/puzzle, idle, roguelike, multiplayer shooter/battle royale, RPG/gacha, racing and narrative/sandbox. Anything that only fits some genres belongs in `context`, `custom.*` or a future genre profile.
- **Facts, not interpretations.** Events record what happened. Concepts such as stall, difficulty wall or churn risk belong in the metrics layer.
- **Privacy first.** No proposal may add personal data, network addresses or precise location to events.
- **Compatibility.** Before v1.0, breaking changes are allowed but must be listed in the changelog. From v1.0, minor versions may only add optional fields, events or enumeration values.

## Other contributions

Bug reports, clarifications and typo fixes in the specification can be sent as regular pull requests when they do not change any requirement.

## Releasing the SDKs

The TypeScript SDK, the Capacitor bridge and the Unity SDK are published as GitHub Releases by `.github/workflows/release-packages.yml`; there is no package registry. To release one, raise `version` in its `package.json` and merge to `main`: the workflow tests it and creates the release (`sdk-typescript-v<version>`, `bridge-capacitor-v<version>` or `sdk-unity-v<version>`). A push that keeps the version releases nothing, and a released version is never rebuilt.

When the SDK version changes, update the bridge's `@aries/sdk` peer and dev dependency to match.

### After a release

A release changes nothing in a game until the game updates to it:

- **TypeScript SDK and Capacitor bridge:** install the new `.tgz` URLs of the releases with `npm install --save-exact <url> <url>` (Duck vs Bread does this with `npm run aries:update`), run the game's tests, run `npx cap sync android` (the bridge's Java comes with the package), and try it on a device.
- **Unity SDK:** change the tag in the game's `Packages/manifest.json` to the new release, for example `"com.aries.sdk": "https://github.com/ironmussa/aries.git#sdk-unity-v0.2.0"`, and let Unity resolve it.

Fix Aries code, its Java included, here and release it; never edit it inside a game's `node_modules` or package cache, where the next install overwrites it.

## License

By contributing, you agree that your contributions are licensed under the [Apache License 2.0](LICENSE).
