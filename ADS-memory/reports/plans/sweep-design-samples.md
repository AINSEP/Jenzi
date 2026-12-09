# Suite sweep follow-up — Design sample browser errors

- At `07e2519`, the sample board mounted but the test timed out on the `Samples: black and white` heading. The board title is an accessible picker button after `8262aad`. The attempted selector refresh reached all twelve screen layout checks, then reproduced a different failure at the clean-console assertion.
- A diagnostic run recorded two failed Google Fonts stylesheet requests and four local HTTP 400 responses from `/api/tools/call`. The exact local tool and validation cause are still unknown. The test was left unchanged because replacing just the locator would not make it green.
- Capture the tool ID and sanitized response for the four loopback errors while keeping the Design store outside the checkout. Use the existing offline stylesheet seam for the known optional font URL. Do not disable storage validation, hide the 400s, or filter all console errors.
- Reapply the picker locator after isolating the causes. Require all twelve screen checks, zero unexpected browser errors, independent agent copy, owner edits, and the narrow viewport navigation. Run the same case green twice and run both root gates.
