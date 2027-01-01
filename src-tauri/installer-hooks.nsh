!macro NSIS_HOOK_POSTINSTALL
  FileOpen $0 "$INSTDIR\sonora-installed.flag" w
  FileClose $0
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  Delete "$INSTDIR\sonora-installed.flag"
!macroend
