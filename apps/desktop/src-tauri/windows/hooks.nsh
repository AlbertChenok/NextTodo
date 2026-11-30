; The installer's hooks (docs/desktop.md#命令行).

; A running `nexttodo mcp` keeps the command line from being replaced, not from being renamed: one in
; use moves aside for the new, and those left by earlier installs go once nothing runs them.
!macro NSIS_HOOK_PREINSTALL
  Delete "$INSTDIR\bin\*.old"
  Delete "$INSTDIR\bin\nexttodo.exe"
  ${If} ${FileExists} "$INSTDIR\bin\nexttodo.exe"
    GetTempFileName $0 "$INSTDIR\bin"
    Delete $0
    Rename "$INSTDIR\bin\nexttodo.exe" "$0.old"
  ${EndIf}
!macroend

; Windows 10 keeps a reminder in the action center, for its link to be clicked there (src/reminders.rs),
; only if the app's shortcut names a COM class for it: any will do, as reminders never start one.
; Updates keep the shortcut the first install made, so it is named on each.
!define TOAST_CLSID "{A3863582-02B3-4B24-A8A8-ABEC5D066363}"
!macro NSIS_HOOK_POSTINSTALL
  ${If} ${FileExists} "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r0 ""
    ${If} $0 P<> 0
      ${IUnknown::QueryInterface} $0 '("${IID_IPersistFile}",.r1)'
      ${If} $1 P<> 0
        ${IPersistFile::Load} $1 '("$SMPROGRAMS\${PRODUCTNAME}.lnk", ${STGM_READWRITE})'
        ${IUnknown::QueryInterface} $0 '("${IID_IPropertyStore}",.r2)'
        ${If} $2 P<> 0
          System::Call '*(&g16 "${TOAST_CLSID}")p.r3'
          System::Call '*${SYSSTRUCT_PROPERTYKEY}(${PKEY_AppUserModel_ToastActivatorCLSID})p.r4'
          System::Call '*${SYSSTRUCT_PROPVARIANT}(${VT_CLSID},,r3)p.r5'
          ${IPropertyStore::SetValue} $2 '($4,$5)'
          System::Free $3
          System::Free $4
          System::Free $5
          ${IPropertyStore::Commit} $2 ""
          ${IUnknown::Release} $2 ""
          ${IPersistFile::Save} $1 '("$SMPROGRAMS\${PRODUCTNAME}.lnk",1)'
        ${EndIf}
        ${IUnknown::Release} $1 ""
      ${EndIf}
      ${IUnknown::Release} $0 ""
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$INSTDIR\bin\*.old"
  RMDir "$INSTDIR\bin"
  RMDir "$INSTDIR"
!macroend
