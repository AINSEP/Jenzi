# Hosted artifact store

The [Create studio](create-studio.md) submits an immutable release candidate. The catalog owns listing and review state. The shared engine owns package validation, signature verification, and isolated installation. Existing host behavior governs plugin activation and assistant-initiated deletion.

## Review and signing

The publisher supplies release notes, compatibility bounds, license, and declared capabilities. The submission includes the exact package digest and test results for that revision. Automated review checks package shape, dependency bounds, compatibility, and whether the package matches its declarations. Human review covers the first public release, newly declared capabilities, and flagged submissions. Show pending, needs changes, approved, published, and withdrawn states. Record decisions against the digest and make feedback visible to the publisher.

After approval, the store signs a release record containing publisher identity, artifact identity, version, package digest, compatibility bounds, and declared capabilities using the shared engine's supported format and a managed signing key. The installer verifies the record and package before activation. Record the signing key identifier and support key rotation and release revocation through the engine's trust configuration. Fail closed on unverified releases and preserve the current installation.

## Versions and updates

A publisher and artifact ID identify a release series. Versions are immutable and follow semantic versioning. Any changed package needs a new version and its own review. The catalog can withdraw a version from discovery and provide a reason to installed clients. A revoked version is ineligible for install, update, or rollback.

Give each workspace an update preference that defaults to manual. If automatic updates are enabled, stage compatible patch updates whose declared capabilities are unchanged. Other updates show their release notes, compatibility, and capability changes before installation. Verify and stage each update before switching the active version. Keep the previous verified compatible version available for recovery. Run state migrations against a copy before switching. If state cannot be restored, surface that consequence before the update.

## Installation isolation

Scope installed artifacts, persistent state, and credential references to the workspace. Run package validation and staged checks in the shared engine's isolated environment, with fixture data and credential-free execution. Keep installed runtime access mediated by the existing engine APIs. A failure in verification, dependency resolution, or migration leaves the active version and its state intact. Show the installed version, provenance, and update policy in the artifact details.

## Monetization

Launch with free listings. Keep pricing and entitlements separate from the signed artifact and add a store-level paid-listings setting that defaults off. When enabled, check entitlements before delivering paid releases and retain the last verified entitlement for an offline grace period according to the store policy. Define provider, revenue share, tax handling, refund policy, and grace period with the store owner before enabling payments. Document who handles customer support and how refunds affect access to future downloads and updates.
