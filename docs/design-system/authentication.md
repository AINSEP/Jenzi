# Authentication pages

Present only the methods configured for the deployment. Label social sign-in buttons with the provider and action, and cover the return, cancellation, and failure states. Offer passkey sign-in through an explicit action with a way to return to other enabled methods. Use labeled email and password fields with appropriate autocomplete values, and link to account recovery where supported.

Keep pending actions readable while the request completes. Report failures in plain language and avoid revealing whether an account exists during recovery. Use the existing identity integration for callbacks, session handling, passkeys, and password verification. Keep provider credentials out of page code.

Review keyboard flow, focus after a failed submission, expired recovery links, and narrow-screen layouts. Check contrast across themes for provider buttons, inline errors, and disabled controls.
