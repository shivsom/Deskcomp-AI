!macro customInstall
  CreateDirectory "$SMPROGRAMS\Cai Lin"
  CreateShortCut "$SMPROGRAMS\Cai Lin\Uninstall Cai Lin.lnk" "$INSTDIR\${UNINSTALL_FILENAME}" "/currentuser"
!macroend

!macro customUnInstall
  Delete "$SMPROGRAMS\Cai Lin\Uninstall Cai Lin.lnk"
  RMDir "$SMPROGRAMS\Cai Lin"
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_ID}"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "electron.app.Cai Lin"
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Also delete everything Cai Lin saved: her memory of you, your settings and keys, and her downloaded voice?" /SD IDNO IDNO keep
    RMDir /r "$APPDATA\Cai Lin"
    keep:
  ${endIf}
!macroend
