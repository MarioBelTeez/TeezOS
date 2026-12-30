# Seamless installs and updates for TeezOS:
# 1. Legacy copies (<= 1.5.2) called `quitAndInstall()` without `/S --force-run`,
#    passing only `--updated`. Switch those runs to silent mode and relaunch the
#    app after extracting so even updating *from* 1.5.2 shows zero wizard pages.
# 2. Fresh installs skip the "Anyone who uses this computer / Only for me" radio
#    page and install per-user (%LOCALAPPDATA%\Programs\TeezOS: no admin rights
#    or future UAC prompts), while existing per-machine installs (C:\Program Files\TeezOS)
#    still upgrade in place without creating a duplicate copy.

!ifndef BUILD_UNINSTALLER
  Var relaunchLegacyUpdate
!endif

!macro customInit
  StrCpy $relaunchLegacyUpdate "0"
  ${if} ${isUpdated}
  ${andIfNot} ${Silent}
    StrCpy $relaunchLegacyUpdate "1"
    SetSilent silent
  ${endif}
!macroend

!macro customInstallMode
  ${if} $hasPerMachineInstallation == "1"
  ${andIf} $hasPerUserInstallation == "0"
    StrCpy $isForceMachineInstall "1"
  ${else}
    StrCpy $isForceCurrentInstall "1"
  ${endif}
!macroend

!macro customInstall
  ${if} $relaunchLegacyUpdate == "1"
  ${andIfNot} ${isForceRun}
    HideWindow
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "--updated"
  ${endif}
!macroend
