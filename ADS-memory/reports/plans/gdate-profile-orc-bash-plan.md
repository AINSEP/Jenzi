**Citation note:** the packed excerpts contain no line numbers, so I cite file path plus the symbol/field that supports each claim. Inventing `file:line` numbers would be fabrication; where a file is named, the claim is in that file.

## 1. MAP

### End-to-end path today in GDate-test

**Entry and navigation**
- Mobile profile entry is `mobile/paper/screens/Profile/MyProfileScreen.tsx`: it calls `useMyProfileScreen`, then renders a top-tab navigator with `EditProfileScreen` and `ProspectsView_Nav`.
- `ui-hooks/screens/Profile/MyProfileScreen.hooks.ts` is a store adapter over `useUserStore`; it derives `userProfile` from `userData.profile` and `dateTimeOptions` from `userData.availability`.
- `mobile/paper/screens/Profile/EditProfileScreen.tsx` calls `useEditProfileIntegration` from `ui-hooks/screens/Profile/EditProfileScreen.hooks.ts`, uses `useGeneralNavigation` from `ui-hooks/navigation/GeneralNavigation.hooks.ts`, and renders accordions for basic profile, preferences, prompts, poll, availability, birthday, base location, permissions and settings.
- The web counterpart is `web-vite/src/material-ui/screens/Profile/EditProfileScreen.tsx`: it reads `useUserStore(state => state.userData?.profile)` directly, keeps its own accordion state in `useWebEditProfileNavigation`, and lazy-loads the MUI pattern files.

**Field editing**
- Mobile `mobile/paper/patterns/Profile/EditBasicProfilePattern.tsx` calls `useEditBasicProfileIntegration` from `ui-hooks/patterns/Profile/EditBasicProfilePattern.hooks.ts`.
- That hook’s `useEditBasicProfileStateManager` selects `userData?.profile`, `privateFormFields`, `userProfileFormFields`, `updateUserDatatByFormFieldsAndColumn` and `fetchDiscoverProspects` from `useUserStore`/`useProspectsStore`.
- Its logic builds `formFieldGroups` with `getProfileBasicFormFieldsByGroup`, derives `allFormFieldsArray`, `formFieldsByName` and `initialValues`, tracks changed fields in `handleFieldChange`, reformats birthday in `interceptAndReformatSpecificFields`, splits private hashtags, calls `updateUserDatatByFormFieldsAndColumn`, then `fetchDiscoverProspects(true, true)`.
- Web `web-vite/src/material-ui/patterns/Profile/EditBasicProfilePattern.tsx` uses the same integration hook, but renders separate MUI `BasicSection`, `DetailsSection`, `SocialSection`, `PrivateSection` and `SubmitSection`.

**State to backend**
- `state-management/StoreManager.ts` re-exports the business handlers from `logic/Bindings.ts` and the Zustand stores, and constructs the singleton `StoreManager`.
- `logic/Bindings.ts` constructs `UserHandler` with `userAPI`, `DatabaseHandler` with `databaseAPI`, `StorageHandler` with `storageAPI`, `AuthHandler` with `authenticationAPI`, then constructs `Coordinator` with all handlers and calls `.init(...)` on each.
- `logic/Coordinator.ts` holds `authData`, `userData`, the handler references, and `runOnUserDataReceived`/`runOnAuthDataReceived`/`externalLogoutFunctions`. `onAuthDataReceived` fans out to user, chat, notification, groups, interactions, group interactions and payments; `onUserDataReceived` fans out to interactions, notifications and payments; `onLogout` fans out to the handlers.
- `state-management/zustand-stores/userStore.ts` is the main profile state store. `updateUserDataInDB` calls `depInject.UserHandler.updateUserData(jsonObject, columnName)`; `updateUserDatatByFormFieldsAndColumn` calls `depInject.UserHandler.updateUserProfileByFormFields(formFields, { columnName })`, then updates `userData`, `userProfileFormFields`, `preferenceFormFields`, `privateFormFields`, and `authStore.hasFinishedOnboarding`; `refreshUserData` calls `UserHandler.getMyUserData`; `handleSaveBirthday` calls `updateUserProfileByFormFields([ageField, birthdayField])`; `handleSavePoll` calls `UserHandler.savePoll`; `handleSavePrompts` calls `UserHandler.savePrompts`.
- The Supabase client is created in `logic/supabase/constants.supabase.ts` (web) or `logic/supabase/constants.supabase.native.ts` (native), using `getSupabaseAPIData(environment)` from `constants.supabase.config` (not packed).
- The packed Supabase API classes are `logic/supabase/api/User.api.supabase.ts` (`upsertUser`, `getUserData`, `updateUserLocationData`, `deleteUserAccount`, `createIncident`), `Database.api.supabase.ts` (`updateUserDataInArray`, `updateUserData` via RPC), `Storage.api.supabase.ts` (`uploadFile`, `uploadFileFromBlob`, `getPublicUrl`, `deleteFile`, etc.), and `Authentication.api.supabase.ts` (session, OTP email/phone, password, OAuth ID token, `verifyPhoneOtp`, `updateUser`, `signOut`).

**Preferences**
- Mobile `mobile/paper/patterns/Profile/EditPreferencesPattern.tsx` and `mobile/paper/screens/Profile/EditPreferences-Details.tsx` call `useEditPreferencesIntegration` / `useEditPreferencesMobile` from `ui-hooks/patterns/Profile/EditPreferencesPattern.hooks.ts`.
- That hook’s `useEditPreferencesStateManager` selects `preferenceFormFields`, `updateUserDatatByFormFieldsAndColumn` and `fetchDiscoverProspects`; submission calls the store with `{ columnName: 'preferences' }` and then refreshes prospects.
- Web `web-vite/src/material-ui/patterns/Profile/EditPreferencesPattern.tsx` uses the same integration hook with MUI `MemberSection`, `SubscriberSection`, `FormErrorDisplay` and `PreferencesActionButtons`.

**Poll**
- Mobile `mobile/paper/patterns/Profile/EditPollPattern.tsx` calls `useEditPoll` from `ui-hooks/patterns/Profile/EditPollPattern.hooks.ts`.
- `useEditPollStateManager` selects `userData`, `handleSavePoll` and `refreshUserData` from `useUserStore`; `useEditPollLogic` validates the question and three options, calls `handleSavePoll`, and `userStore.handleSavePoll` saves via `UserHandler.savePoll` then updates the profile poll.
- Web `web-vite/src/material-ui/patterns/Profile/EditPollPattern.tsx` uses the same `useEditPoll` hook with MUI inputs.

**Prompts**
- Mobile `mobile/paper/patterns/Profile/EditUserPromptsPattern.tsx` calls `useEditUserPromptsIntegration` from `ui-hooks/patterns/Profile/EditUserPromptsPattern.hooks.ts`.
- `useEditUserPromptsLogic` directly calls `useUserStore` for `userData?.profile`, `profile.prompts` and `handleSavePrompts`; the store then calls `UserHandler.savePrompts`.
- Web `web-vite/src/material-ui/patterns/Profile/EditUserPromptsPattern.tsx` uses the same integration hook with MUI prompt fields.

**Images**
- Mobile `mobile/paper/patterns/Profile/UserProfileImageUploadPattern.tsx` calls `useUserProfileImageUploadMobile` from `ui-hooks/patterns/Profile/UserProfileImageUploadPattern.hooks.ts`.
- `useImageUploadStateManager` selects from `useUserStore` and `useImageStore`; mobile upload calls `handleImageProfilePickOnMobile`, which goes through `state-management/zustand-stores/imageStore.ts` → `processProfileImage` (compression + `userHandlerService.saveProfileImageFromUri`) → `updateProfileImageInStateAndServer` → `userStore.updateUserProfile` + `userHandlerService.updateNumValidImagesInDB`.
- Web `web-vite/src/material-ui/screens/Profile/EditProfileScreen.tsx` lazy-loads `@/material-ui/patterns/Images/UserProfileImageUploadPattern` (file not packed); the shared hook `useImageUploadPatternIntegration` in the same hook file handles the web `File` path via `handleImageProfilePickOnWeb`.

**Birthday**
- Mobile `mobile/paper/screens/Profile/SaveBirthday.tsx` calls `useSaveBirthdayIntegration` from `ui-hooks/screens/Profile/SaveBirthday.hooks.ts`; `useSaveBirthdayStateManager` selects `userData?.profile` and `handleSaveBirthday` from `useUserStore`.
- Mobile `mobile/paper/screens/Profile/EditProfileScreen.tsx` also mounts `BirthdayInput` from `mobile/paper/patterns/Onboarding/EditBirthdayPattern`; its hook `ui-hooks/patterns/Profile/EditBirthdayPattern.hooks.ts` uses `useUserStore` `handleSaveBirthday`.
- Web `web-vite/src/material-ui/patterns/Profile/EditBirthdayPattern.tsx` uses the same `useEditBirthdayIntegration` with MUI month/day/year fields and error modal/snackbar.

**Base location**
- Mobile `mobile/paper/screens/Profile/EditBaseLocation.tsx` calls `useEditLocationIntegration` from `ui-hooks/patterns/Profile/EditBaseLocationPattern.hooks.ts` and `usePermissionsIntegration` from `ui-hooks/patterns/General/PermissionsPattern.hooks.native.ts`.
- `useEditLocationStateManager` selects `userData?.profile` from `useUserStore`, `getCurrentLocation`/`saveBaseLocation`/`baseLocation` from `useLocationStore`, and `fetchDiscoverProspects` from `useProspectsStore`.
- `state-management/zustand-stores/locationStore.ts` `saveBaseLocation` calls `depInject.UserHandler.saveBaseLocation(location)` and updates `userProfileFormFields.baseLocationField`; `saveCurrentLocationInDB` calls `UserHandler.updateUserData({ current_location }, 'private_data')`.
- Web `web-vite/src/material-ui/patterns/Profile/EditBaseLocationPattern.tsx` uses the same `useEditLocationIntegration`, plus `usePermissionsIntegration`.

**Permissions, settings, phone verification**
- Mobile `mobile/paper/patterns/Profile/PermissionsPattern.tsx` calls `usePermissionsIntegration` from the native permissions hook.
- Mobile `mobile/paper/screens/Profile/Settings/SettingsPattern.tsx` calls `useSettingsPatternIntegration`; pause toggling goes through `userStore.saveProfileIsPaused` → `UserHandler.saveProfileIsPaused`; notification toggles go through the notification store; `LogoutPattern`/`DeletePattern` are rendered below.
- Mobile `mobile/paper/patterns/Profile/EditPhoneVerificationPattern.tsx` calls `usePhoneVerificationIntegration` from the onboarding phone hook; that path uses `authStore.sendPhoneOTP`/`verifyPhoneOTP` (declared in `state-management/__interfaces__/auth-sm.interface.ts`), which call `AuthHandler` and `authenticationAPI` (`verifyPhoneOtp`, `updateUser`, etc.).

**Auth bootstrap**
- `state-management/zustand-stores/authStore.ts` `initializeApp` calls `AuthHandler.getAuthData`, then `Coordinator.onAuthDataReceived(authData)`, then `onLogin(authData)`.
- `onLogin` calls `fetchAndSetupUserData`; that calls `getUserStore.refreshUserData()`, `userStore.initializeUserState(userData)`, `locationStore.initializeLocationState(userData)`, and updates auth state.
- `logout` calls `Coordinator.onLogout()` and resets user/location stores.

### Duplication between `mobile/` and `web-vite/`

All of these are duplicated **orchestration/UI logic**, even where the same hook is reused:

1. **Basic profile form**: `mobile/paper/patterns/Profile/EditBasicProfilePattern.tsx` vs `web-vite/src/material-ui/patterns/Profile/EditBasicProfilePattern.tsx`. Both call `useEditBasicProfileIntegration`, but both independently render basic/details/social/private sections, error display and submit.
2. **Preferences**: `mobile/paper/patterns/Profile/EditPreferencesPattern.tsx` plus `mobile/paper/screens/Profile/EditPreferences-Details.tsx` vs `web-vite/src/material-ui/patterns/Profile/EditPreferencesPattern.tsx`. All use `useEditPreferencesIntegration`/`useEditPreferencesMobile`, but each re-renders member/subscriber groups, field mapping, snackbar and modal.
3. **Poll**: `mobile/paper/patterns/Profile/EditPollPattern.tsx` vs `web-vite/src/material-ui/patterns/Profile/EditPollPattern.tsx`. Both call `useEditPoll`; both duplicate question/options/visibility/buttons/prompt modal/snackbar.
4. **Prompts**: `mobile/paper/patterns/Profile/EditUserPromptsPattern.tsx` vs `web-vite/src/material-ui/patterns/Profile/EditUserPromptsPattern.tsx`. Both call `useEditUserPromptsIntegration`; both duplicate the three prompt inputs, switch, prompt modal and snackbar.
5. **Birthday**: `mobile/paper/screens/Profile/SaveBirthday.tsx` + `mobile/paper/patterns/Onboarding/EditBirthdayPattern` vs `web-vite/src/material-ui/patterns/Profile/EditBirthdayPattern.tsx`. All use `useEditBirthdayIntegration`; each duplicates month/day/year fields, age/error display, error modal and snackbar.
6. **Base location**: `mobile/paper/screens/Profile/EditBaseLocation.tsx` vs `web-vite/src/material-ui/patterns/Profile/EditBaseLocationPattern.tsx`. Both call `useEditLocationIntegration`; both duplicate the map container, permission row, current-location warning, save button and snackbar.
7. **Profile images**: `mobile/paper/patterns/Profile/UserProfileImageUploadPattern.tsx` vs the web image pattern lazy-loaded in `web-vite/src/material-ui/screens/Profile/EditProfileScreen.tsx` (file not packed). Both are served by `ui-hooks/patterns/Profile/UserProfileImageUploadPattern.hooks.ts`, which has separate web/mobile handlers (`handleImagePickWrapper` vs `handleImageChosen`).
8. **Edit-profile screen shell**: `mobile/paper/screens/Profile/EditProfileScreen.tsx` vs `web-vite/src/material-ui/screens/Profile/EditProfileScreen.tsx`. Both orchestrate the same set of profile panels (basic, preferences, prompts, poll, availability, birthday, base location, permissions, settings), one with Paper `List.Accordion`, the other with MUI `Accordion`.
9. **Own-profile view**: `mobile/paper/screens/Profile/MyProfileScreen.tsx` (top tab `ProspectsView_Nav`) vs `web-vite/src/material-ui/screens/Profile/ViewMyProfile.tsx` (renders `ProspectView` with own profile, `canInteract={false}`).
10. **Permissions**: `mobile/paper/patterns/Profile/PermissionsPattern.tsx` vs the web `PermissionsPattern` lazy-loaded by `web-vite/src/material-ui/screens/Profile/EditProfileScreen.tsx` (web file not packed). Both wrap the permissions integration.
11. **Settings**: `mobile/paper/screens/Profile/Settings/SettingsPattern.tsx` vs the web `SettingsPattern` lazy-loaded by `web-vite/src/material-ui/screens/Profile/EditProfileScreen.tsx` (web file not packed). Both wrap `useSettingsPatternIntegration`.

## 2. PLAN

### Behaviours that must be preserved

1. Profile fields are grouped into basic/details/social/private; only changed fields are saved; private hashtags go to `private_data`, everything else to `profile` (`ui-hooks/patterns/Profile/EditBasicProfilePattern.hooks.ts`).
2. After profile, preference or base-location saves, discover prospects are refreshed with `fetchDiscoverProspects(true, true)` (`EditBasicProfilePattern.hooks.ts`, `EditPreferencesPattern.hooks.ts`, `EditBaseLocationPattern.hooks.ts`).
3. Birthday saves the full 16-key birthday suite and the derived age; minimum age 18; `mmddyyyy` input; snackbar plus error modal (`userStore.handleSaveBirthday`, `EditBirthdayPattern.hooks.ts`, `SaveBirthday.hooks.ts`).
4. Poll saves a question plus exactly three options, validates them, supports “create own polls”, “hide/skip poll”, prompt modal and snackbar (`EditPollPattern.hooks.ts`).
5. Prompts save up to three question/answer pairs, require at least one complete pair, save all three including empty ones to clear old data, and call `onSave` only with non-empty pairs (`EditUserPromptsPattern.hooks.ts`).
6. Preferences save per changed field to the `preferences` column, support the mobile edit modal, and refresh prospects (`EditPreferencesPattern.hooks.ts`).
7. Images are six slots maximum, required-image count is shown, upload works for web `File` and mobile URI, `current_profile_images` and `num_valid_images` are persisted, and the old image is deleted (`imageStore.ts`, `UserProfileImageUploadPattern.hooks.ts`).
8. Base location saves through `locationStore.saveBaseLocation`, updates `baseLocationField`, and refreshes prospects; map marker, current location, permission toggle and snackbar remain (`EditBaseLocationPattern.hooks.ts`, `locationStore.ts`).
9. Permissions still request location and notification access (`PermissionsPattern.tsx`).
10. Settings still pause the profile, toggle web/mobile notifications, log out, delete the account and open legal links (`SettingsPattern.tsx`).
11. Phone verification still supports existing-number continue/change, country code, 10-digit local number, SMS consent, send OTP, six-digit OTP, resend, inline error and error modal (`EditPhoneVerificationPattern.tsx`).
12. Navigation still reaches Edit Profile, View Profile, Settings and Onboarding developer entry; testIDs and accordions remain (`EditProfileScreen.tsx`, `MyProfileScreen.tsx`, `ProfileOverview.tsx`).
13. Auth still runs `Coordinator.onAuthDataReceived` and `onUserDataReceived`, and logout still resets all stores (`authStore.ts`, `Coordinator.ts`, `StoreManager.ts`).

### Ordered steps

**Step 0 — Characterization tests first (no code movement).**
Add smoke/characterization tests for the behaviours above on both platforms, using the existing test commands in `package.json`. Do not change imports. The app remains untouched.

**Step 1 — Create the slice skeleton and copy the pure contracts.**
Create `features/profile/core`, `features/profile/hooks`, `features/profile/ui-native`, `features/profile/ui-web`.

Copy **as-is** from GDate:
- `packages/core/types/errors.ts`
- `packages/core/types/image.types.ts`
- `packages/core/types/profile.types.ts`
- `packages/core/types/index.ts`
- `packages/core/ports/auth.port.ts`
- `packages/core/ports/storage.port.ts`
- `packages/core/ports/user-data.port.ts`
- `packages/core/ports/index.ts`

These are pure TypeScript and contain no Expo-specific APIs. `ArrayBuffer` is supported by React Native 0.74/Expo 51. No app file imports them yet, so the app still works.

**Step 2 — Add adapters backed by the existing live Supabase APIs.**
- `packages/data-supabase/user-data.adapter.ts`: port the class, but inject the existing `userAPI` and `databaseAPI` from `logic/Bindings.ts` rather than a new `SupabaseClient`. Map `getProfile` to `userAPI.getUserData`, `updateProfileFields` to `databaseAPI.updateUserData`, and `updateProfileImageAtIndex` to `databaseAPI.updateUserDataInArray`. Those RPC calls already exist in `logic/supabase/api/Database.api.supabase.ts`.
- `packages/data-supabase/storage.adapter.ts`: port the class, but use the existing `storageAPI` from `logic/Bindings.ts` (`uploadFileFromBlob`, `getPublicUrl`, `deleteFile`) and the `images` bucket. Change the upload input from raw `ArrayBuffer` to the `Blob`/`Uint8Array` shape accepted by the live storage API; Expo 51/RN 0.74 does not guarantee `File`/`Blob` parity with the web.
- `packages/data-supabase/auth.adapter.ts`: port the class, but make `syncSession` read the session already held by `AuthHandler`/`Coordinator` or call `supabaseClient.auth.getSession()` once at auth bootstrap. Do not create a second auth listener.

Add adapter unit tests with mock APIs. No UI imports yet; app still works.

**Step 3 — Move pure business rules and prove parity.**
- `packages/features/profile/core/birthday.ts`: **copy as-is**. It uses `date-fns`, already in `package.json`.
- `packages/features/profile/core/profile.validation.ts`: **copy as-is structurally**, then add legacy profile fields from `logic/forms/userProfile.formfields.ts`. The legacy Yup schema is not packed, so keep the existing Yup validation authoritative until parity tests cover every field.
- `packages/features/profile/core/edit-profile.use-case.ts`: **copy as-is for field splitting and birthday transformation**, but add the legacy age update: `userStore.handleSaveBirthday` currently saves both the birthday suite and the age field. Either compute age in the use-case or keep birthday saves in the legacy store until the age path is ported.
- `packages/features/profile/core/reorder-images.use-case.ts`: **copy the algorithm**, but change persistence to `updateProfileImageAtIndex`/`update_user_data_array`, because the live image path uses the array RPC, not a path-based `update_user_data` write.

Write unit tests with mock ports: private hashtags go to `private_data`; other fields go to `profile`; birthday is transformed; empty changes are a no-op; network errors return `Result` errors; reorder reindexes all slots. No UI wiring.

**Step 4 — Add a feature state manager that wraps the existing Zustand stores.**
Create `features/profile/hooks/useProfileStateManager.ts` with selectors exactly matching the existing per-pattern state managers: `useUserStore`, `useProspectsStore`, `useLocationStore`, `useImageStore`. Re-export the existing `ui-hooks` profile hooks through the feature barrel so no import breaks. The app still uses the same stores and UI.

**Step 5 — Migrate Birthday end-to-end.**
- Keep `mobile/paper/screens/Profile/SaveBirthday.tsx`, `mobile/paper/patterns/Onboarding/EditBirthdayPattern`, and `web-vite/src/material-ui/patterns/Profile/EditBirthdayPattern.tsx`.
- Change their hook imports to the feature hook, which internally still calls `userStore.handleSaveBirthday`.
- Preserve age calculation, 18+ validation, `mmddyyyy` formatting, snackbar and error modal.
- Run mobile and web birthday tests.

**Step 6 — Migrate Poll.**
- Move `useEditPollStateManager` into the feature hook; keep `useEditPoll` as a compatibility wrapper.
- Use the feature validation (`validatePollData`, `ensureThreeOptions`) and call `userStore.handleSavePoll` until the use-case is fully wired.
- Preserve allow-own-prompt, hide/skip, prompt modal, snackbar.

**Step 7 — Migrate Prompts.**
- Move the direct `useUserStore` access out of `useEditUserPromptsLogic` into a feature state manager.
- Add a prompts use-case that validates at least one complete pair and saves all three entries, including empty ones.
- Preserve the category prompt modal, per-field errors and snackbar.

**Step 8 — Migrate Preferences.**
- Consolidate `useEditPreferencesIntegration` and `useEditPreferencesMobile` under the feature hooks.
- Use one field config shared by mobile and web, with platform renderers.
- Preserve per-field saves to `preferences`, the mobile modal, success snackbar and prospect refresh.

**Step 9 — Migrate Basic Profile.**
- Move `useEditBasicProfileStateManager`, logic and UI hooks into the feature slice; keep `ui-hooks/patterns/Profile/EditBasicProfilePattern.hooks.ts` as a re-export.
- Use the feature `editProfile` use-case for changed-field saves, private-hashtag separation and birthday reformatting.
- After both platforms pass, replace the duplicated section rendering with a shared field config and platform-specific `FormElement` renderers.

**Step 10 — Migrate Images.**
- Web hook: port `useImageUpload.ts` with `File.arrayBuffer()`.
- Native hook: new implementation using `expo-image-picker` + `expo-file-system` + the existing `compressImage` from `logic/util/expo.crossPlatform`, producing the same `ImageUploadInput`.
- Wire the feature `uploadImage` use-case: upload, persist the image at the index, then delete the old image only after success.
- Replace the internals of `UserProfileImageUploadPattern.tsx` and the web image pattern. Preserve six slots, max size/type validation, required count, `num_valid_images`, testIDs and error modal.

**Step 11 — Migrate Base Location.**
- Move `useEditLocationStateManager`, logic and UI into the feature slice; keep a compatibility re-export.
- Preserve `InteractiveMap`, permission row/toggle, current-location marker, save button, snackbar and `fetchDiscoverProspects(true, true)`.
- Keep `locationStore.saveBaseLocation` and `UserHandler.saveBaseLocation` as the write path until the location feature is separately ported.

**Step 12 — Migrate Permissions, Settings and phone verification behind ports.**
- Treat phone verification as an auth concern, not profile business logic: define an `AuthPort`-style seam and keep `authStore.sendPhoneOTP`/`verifyPhoneOTP`.
- Preserve existing-number continue/change, country code, 10-digit input, SMS consent, six-digit OTP, resend, inline error and error modal.
- Settings keeps `saveProfileIsPaused`, notification toggles, logout and delete. Permissions keeps location/notification requests.

**Step 13 — Remove legacy duplication and re-point imports.**
- Delete or re-export the duplicated profile hooks from `ui-hooks`.
- Update `mobile/paper/screens/Profile/EditProfileScreen.tsx` and `web-vite/src/material-ui/screens/Profile/EditProfileScreen.tsx` to consume the feature hooks.
- Keep `state-management/StoreManager.ts` as the composition root and `Coordinator` as the auth/user coordination point.
- Run the full mobile, web and adapter suites.

### GDate files: copy-as-is vs needs changes for Expo 51

**Copy as-is (pure/platform-neutral):**
- `packages/core/types/errors.ts`, `image.types.ts`, `profile.types.ts`, `index.ts`
- `packages/core/ports/auth.port.ts`, `storage.port.ts`, `user-data.port.ts`, `index.ts`
- `packages/features/profile/core/birthday.ts`
- `packages/features/profile/core/profile.validation.ts` (then extend to legacy fields)
- `packages/features/profile/core/edit-profile.use-case.ts` (then add age preservation)
- `packages/features/profile/core/profile.factory.ts` (shape only; adapter construction changes)

**Needs changes for Expo 51 / GDate-test:**
- `packages/data-supabase/auth.adapter.ts`: must integrate with the existing `AuthHandler`/`Coordinator` session, not a second auth listener; Expo native uses `AsyncStorage` persistence and `detectSessionInUrl: false` (`logic/supabase/constants.supabase.native.ts`).
- `packages/data-supabase/user-data.adapter.ts`: inject the existing `userAPI`/`databaseAPI` so behavior stays identical; the raw Supabase client would bypass the live handler/caching path.
- `packages/data-supabase/storage.adapter.ts`: use the live `storageAPI`, and convert `ArrayBuffer` to the `Blob`/`Uint8Array` shape accepted by Expo 51; `getPublicUrl`/`deleteFile` signatures differ from the GDate adapter.
- `packages/features/profile/core/upload-image.use-case.ts`: needs image compression and native URI conversion before upload; the GDate version assumes `ArrayBuffer` already exists.
- `packages/features/profile/core/reorder-images.use-case.ts`: change to the array RPC (`update_user_data_array`) used by `Database.api.supabase.ts`.
- `packages/features/profile/core/profile.mapper.ts`: needs to map the legacy `UserData.profile` JSONB shape to the new `UserProfile` core type.
- `packages/features/profile/hooks/useProfileQuery.ts`, `useUpdateProfileMutation.ts`, `useUploadImageMutation.ts`, `useReorderImagesMutation.ts`: they import `@tanstack/react-query`, which is **not** in `package.json`. Either add it (React 18.2 is compatible) or reimplement behind the same DI interfaces using the existing Zustand/React state.
- `packages/features/profile/hooks/useEditProfile.ts`: imports `@tanstack/react-form`, also **not** in `package.json`. Either add it or keep Formik and expose the same `{ form, handleSubmit, isPending, error, rehydrationError }` contract.
- `packages/features/profile/hooks/useImageUpload.ts`: uses the web `File` API; it can be copied for `web-vite`, but native needs a separate URI-based hook.
- `packages/features/profile/core/profile.context.ts`: referenced by `packages/features/profile/core/index.ts` but not packed; must be created.
- All `index.ts` barrels: adjust import paths and re-exports.

## 3. RISKS

**Shared stores**
- Risk: a new TanStack Query cache or feature-local state diverges from the singleton `useUserStore`/`useProspectsStore` created in `state-management/zustand-stores/StoreManager.ts`. Profile saves would update one and leave the other stale.
- First test: `profile-store-parity.test.ts` — seed `useUserStore` with `userData`, run the feature save through the adapter, assert `userData.profile`, `userProfileFormFields` and `authStore.hasFinishedOnboarding` match the server response.

**Coordinator coupling**
- Risk: bypassing `UserHandler`/`Coordinator` means `Coordinator.onUserDataReceived` is never called, so chat, notifications, interactions and payments keep stale user data. `logic/Coordinator.ts` fans out to those handlers.
- First test: `coordinator-profile.test.ts` — mock all handlers, call `onAuthDataReceived` then `onUserDataReceived`, assert each handler is called and `coordinator.userData` is set; then assert the feature save path still triggers the user-data callback or an equivalent store update.

**Navigation**
- Risk: moving panels out of `EditProfileScreen` breaks accordion routes, the MyProfile top tabs, Settings navigation or the developer onboarding entry. `ProfileOverview.tsx` calls `navigateToSettingsOverview` and `navigateToMyProfile`.
- First test: `EditProfileScreen.navigation.test.tsx` with a mock `useGeneralNavigation`; assert every accordion renders and both navigation functions are called. Add `MyProfileScreen` tab test.

**Image upload**
- Risk: web `File` vs native URI, missing compression, wrong storage path, DB array update mismatch, deleting the old image before the new upload succeeds. `imageStore.ts` currently compresses and updates both the user store and `num_valid_images`; `storage.adapter.ts` uses `{userId}/{fileName}` and the `images` bucket.
- First test: `upload-image.use-case.test.ts` with mock `StoragePort`/`UserDataPort` — success uploads, persists at index, deletes old; failure does not delete old and does not write DB. Add `useImageUpload.native.test.ts` for URI → ArrayBuffer and compression.

**Phone verification**
- Risk: moving phone verification into the profile slice breaks OTP state, country code handling, resend, or the existing-number path. `EditPhoneVerificationPattern.tsx` depends on `usePhoneVerificationIntegration` and `authStore.sendPhoneOTP`/`verifyPhoneOTP`.
- First test: `EditPhoneVerificationPattern.test.tsx` with mocked `authenticationAPI` — existing number continue; change number → 10 digits + consent → send OTP → six digits → verify; resend; error modal.

**Location**
- Risk: base-location saves no longer update `locationStore`/`baseLocationField` or refresh prospects; permissions break on native vs web. `locationStore.saveBaseLocation` calls `UserHandler.saveBaseLocation` and updates `userProfileFormFields.baseLocationField`; `EditBaseLocationPattern.hooks.ts` calls `fetchDiscoverProspects(true, true)`.
- First test: `EditBaseLocationPattern.hooks.test.ts` with mock location/prospects stores — save calls `saveBaseLocation`, then `fetchDiscoverProspects(true, true)`; denied permission path shows the toggle and does not save.

**Birthday**
- Risk: losing the age field write or the exact 16-key suite shape. `userStore.handleSaveBirthday` writes both `ageField` and `birthdayField`; GDate’s `editProfile` only transforms the birthday suite.
- First test: `birthday.use-case.test.ts` with golden fixtures for all 16 keys, plus assertions that age is saved and under-18/invalid dates are rejected.

**Poll / prompts**
- Risk: poll saves invalid options; prompts save only non-empty entries and leave stale prompts. `EditPollPattern.hooks.ts` validates three options; `EditUserPromptsPattern.hooks.ts` saves all three entries but calls `onSave` with only non-empty ones.
- First test: `EditPollPattern.hooks.test.ts` (empty question or two options → error, no save; hide poll skips validation) and `EditUserPromptsPattern.hooks.test.ts` (one complete + two empty → all three persisted, `onSave` gets one).

**Preferences**
- Risk: wrong target column or field mapping; mobile modal save path diverges from web. `EditPreferencesPattern.hooks.ts` uses `{ columnName: 'preferences' }` and refreshes prospects.
- First test: `EditPreferencesPattern.hooks.test.ts` — change one field, assert `updateUserDatatByFormFieldsAndColumn` receives `columnName: 'preferences'`, then `fetchDiscoverProspects`; mobile modal open/save test.

**Settings / pause / logout**
- Risk: pause toggle does not update `userData`, notification toggle does not revert on error, logout does not reset stores. `SettingsPattern.tsx` uses `saveProfileIsPaused`; `StoreManager.resetAppState` resets all stores.
- First test: `SettingsPattern.test.tsx` — pause toggle calls `saveProfileIsPaused` and updates `userData.profile.profile_is_paused`; notification toggle reverts on rejected API; logout calls `Coordinator.onLogout` and store reset.

**Auth adapter session**
- Risk: `SupabaseAuthAdapter.syncSession` caches a stale session or runs before `AuthHandler` has auth data, so profile queries use a null user ID.
- First test: `auth.adapter.test.ts` — `syncSession` caches a session, `getCurrentUserId` returns it, sign-out clears it; call order with `authStore.initializeApp`.

**Expo 51 dependency mismatch**
- Risk: GDate hooks import `@tanstack/react-query` and `@tanstack/react-form`, which are absent from `package.json`; an agent copying them gets immediate module-resolution failures.
- First test: a jest-expo smoke test that imports every feature hook; run `npm run test:ci`. If the dependencies are not added, the test should fail before any UI migration.

## 4. JENZI

### What Jenzi needs to import and run the web version

**Import/copy**
```bash
cp -R GDate-test /workspace/gdate-test
cd /workspace/gdate-test
```

**Install and run**
```bash
npm install
npm run web
```
- `npm install` is required because `package.json` declares `postinstall: patch-package`; the patches directory must exist or install will fail.
- `npm run web` is the evidenced web command: `DARK_MODE=media expo start --web` (`package.json`).
- For autonomous, non-watch testing:
```bash
npm run test:ci
npm run test:web
npm run lint
```
`npm test` is watch mode (`--watchAll`), so an agent should not use it. `npm run test:web` requires `jest.config.web.js`, which is not in the packed text.

**Web-vite**
- The packed material contains `web-vite/src/...` source files but no `web-vite/package.json`, Vite config, tsconfig or scripts. An agent cannot reliably run the Vite web app from this text; it must be given those files. The only evidenced runnable web command is the Expo web script above.

### Environment variable names

Names visible in the provided text:
- `NODE_ENV` — used by `logic/supabase/constants.supabase.ts` and `logic/supabase/constants.supabase.native.ts`, and set to `test` by the test scripts.
- `DARK_MODE` — set by the `web` script in `package.json`.

The Supabase URL/key variable names are **not** in the packed text: both Supabase client files call `getSupabaseAPIData(env)` from `logic/supabase/constants.supabase.config.ts`, which is not included. Jenzi must be given that config file or the names; it must not guess them. OAuth/client-id names are likewise not in the text and must be supplied out-of-band, never embedded in the repo.

### What blocks an agent

1. **Missing build/config files.** The text does not include `babel.config.js`, `tsconfig.json`, `metro.config.js`, `jest.config.js`, `jest.config.web.js`, `app.json`/`app.config`, `index.js`, or the `patches/` directory. `package.json` declares `"main": "index.js"` and `postinstall: patch-package`, so both are hard blockers.
2. **Missing Supabase config.** `logic/supabase/constants.supabase.ts` imports `getSupabaseAPIData` from `constants.supabase.config` (not packed) and `AsyncStorageWeb` from `logic/util/AsyncStorageWeb` (not packed). The native client imports the same config.
3. **Missing web notification store.** `state-management/zustand-stores/StoreManager.ts` imports `createNotificationStore` from `./notifications/notificationStore`, but the packed file is `notificationStore.native.ts`. Web resolution needs a web `notificationStore.ts`, which is not provided.
4. **Missing backend schema/migrations.** The packed text has TypeScript schema types (`logic/supabase/db-types/*`) but no SQL migrations or RPC definitions. The profile adapters depend on `update_user_data` and `update_user_data_array`, and storage depends on the `images` bucket. Jenzi needs a test Supabase project or mocks; otherwise the web app cannot authenticate or persist.
5. **Missing TanStack dependencies.** `packages/features/profile/hooks/useProfileQuery.ts`, `useUpdateProfileMutation.ts`, `useUploadImageMutation.ts`, `useReorderImagesMutation.ts` import `@tanstack/react-query`, and `useEditProfile.ts` imports `@tanstack/react-form`. Neither is in `package.json`. An agent must either add them or rewrite the hooks behind the same DI interfaces.
6. **Native-only modules in the shared import graph.** `StoreManager.ts` imports `@react-native-async-storage/async-storage`, `expo-calendar`, `react-native-gifted-chat`, and the native notification store. Expo web may resolve some through react-native-web, but native modules can fail at bundle time. The agent should run the web build early and fix imports rather than assume it works.
7. **`File` / `Blob` / `ArrayBuffer` platform split.** `features/profile/hooks/useImageUpload.ts` uses the web `File` API; Expo 51 native does not have it. The storage adapter uploads `ArrayBuffer`, while the live storage API is typed around `Blob`/`File`. An agent must implement separate web and native conversion paths.
2. **Interactive Expo server.** `npm run web` starts a dev server and waits; for autonomy Jenzi needs a headless/CI variant or a static export command, neither of which is declared in `package.json`.
3. **No line-numbered source map.** The packed text is a concatenation without line numbers, so an agent cannot reliably apply `file:line` patches; it should operate on whole files or use the real repository, not the packed text.