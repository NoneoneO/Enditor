!include nsDialogs.nsh

!define MUI_UNICON "${TAURIDIR}\icons\icon.ico"

Var EnditorOptDialog
Var EnditorOptIntroLabel
Var EnditorOptContextCheckbox
Var EnditorOptAssocCheckbox
Var EnditorOptContextState
Var EnditorOptAssocState

!macro ENDITOR_REGISTER_EXT ext
  WriteRegStr HKCU "Software\Enditor\Capabilities\FileAssociations" "${ext}" "Enditor.Document"
  WriteRegStr HKCU "Software\Classes\${ext}\OpenWithProgids" "Enditor.Document" ""
  WriteRegStr HKCU "Software\Classes\${ext}" "" "Enditor.Document"
!macroend

!macro ENDITOR_UNREGISTER_EXT ext
  DeleteRegValue HKCU "Software\Classes\${ext}\OpenWithProgids" "Enditor.Document"
  ReadRegStr $0 HKCU "Software\Classes\${ext}" ""
  StrCmp $0 "Enditor.Document" 0 +2
    DeleteRegValue HKCU "Software\Classes\${ext}" ""
!macroend

!macro NSIS_HOOK_PREFINISHPAGE
  ; Remove the "Create desktop shortcut" checkbox from the Finish page
  !undef MUI_FINISHPAGE_SHOWREADME
  !undef MUI_FINISHPAGE_SHOWREADME_TEXT
  !undef MUI_FINISHPAGE_SHOWREADME_FUNCTION

  ; Add a native checkbox page for optional system integration before the Finish page
  Page custom EnditorOptionsPageCreate EnditorOptionsPageLeave

  Function EnditorOptionsPageCreate
    ${If} $PassiveMode = 1
    ${OrIf} ${Silent}
      Abort
    ${EndIf}

    !insertmacro MUI_HEADER_TEXT "附加选项" "选择要启用的系统集成功能"

    nsDialogs::Create 1018
    Pop $EnditorOptDialog
    ${If} $EnditorOptDialog == error
      Abort
    ${EndIf}

    ${NSD_CreateLabel} 0 0 100% 20u "请勾选需要启用的集成项，点击下一步完成安装："
    Pop $EnditorOptIntroLabel

    ${NSD_CreateCheckbox} 0 28u 100% 16u "在资源管理器右键菜单中添加「使用 Enditor 打开」"
    Pop $EnditorOptContextCheckbox
    ${If} $EnditorOptContextState == ""
    ${OrIf} $EnditorOptContextState == ${BST_CHECKED}
      ${NSD_Check} $EnditorOptContextCheckbox
    ${EndIf}

    ${NSD_CreateCheckbox} 0 50u 100% 24u "将 Enditor 注册为 .txt / .md / .yaml / .json 等文本文件的默认打开方式"
    Pop $EnditorOptAssocCheckbox
    ${If} $EnditorOptAssocState == ${BST_CHECKED}
      ${NSD_Check} $EnditorOptAssocCheckbox
    ${EndIf}

    nsDialogs::Show
  FunctionEnd

  Function EnditorOptionsPageLeave
    ${NSD_GetState} $EnditorOptContextCheckbox $EnditorOptContextState
    ${NSD_GetState} $EnditorOptAssocCheckbox $EnditorOptAssocState

    ${If} $EnditorOptContextState == ${BST_CHECKED}
      WriteRegStr HKCU "Software\Classes\*\shell\Enditor" "" "使用 Enditor 打开"
      WriteRegStr HKCU "Software\Classes\*\shell\Enditor" "Icon" "$INSTDIR\${MAINBINARYNAME}.exe,0"
      WriteRegStr HKCU "Software\Classes\*\shell\Enditor\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
    ${EndIf}

    ${If} $EnditorOptAssocState == ${BST_CHECKED}
      WriteRegStr HKCU "Software\Classes\Enditor.Document" "" "Enditor 文档"
      WriteRegStr HKCU "Software\Classes\Enditor.Document\DefaultIcon" "" "$INSTDIR\${MAINBINARYNAME}.exe,0"
      WriteRegStr HKCU "Software\Classes\Enditor.Document\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'

      WriteRegStr HKCU "Software\Classes\Applications\${MAINBINARYNAME}.exe" "FriendlyAppName" "Enditor"
      WriteRegStr HKCU "Software\Classes\Applications\${MAINBINARYNAME}.exe\DefaultIcon" "" "$INSTDIR\${MAINBINARYNAME}.exe,0"
      WriteRegStr HKCU "Software\Classes\Applications\${MAINBINARYNAME}.exe\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'

      WriteRegStr HKCU "Software\Enditor\Capabilities" "ApplicationName" "Enditor"
      WriteRegStr HKCU "Software\Enditor\Capabilities" "ApplicationDescription" "轻量工业风文本与 Markdown 编辑器"
      WriteRegStr HKCU "Software\RegisteredApplications" "Enditor" "Software\Enditor\Capabilities"

      !insertmacro ENDITOR_REGISTER_EXT ".txt"
      !insertmacro ENDITOR_REGISTER_EXT ".md"
      !insertmacro ENDITOR_REGISTER_EXT ".markdown"
      !insertmacro ENDITOR_REGISTER_EXT ".yaml"
      !insertmacro ENDITOR_REGISTER_EXT ".yml"
      !insertmacro ENDITOR_REGISTER_EXT ".json"
      !insertmacro ENDITOR_REGISTER_EXT ".toml"
      !insertmacro ENDITOR_REGISTER_EXT ".ini"
      !insertmacro ENDITOR_REGISTER_EXT ".conf"
      !insertmacro ENDITOR_REGISTER_EXT ".log"
    ${EndIf}

    ${If} $EnditorOptContextState == ${BST_CHECKED}
    ${OrIf} $EnditorOptAssocState == ${BST_CHECKED}
      System::Call 'shell32.dll::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
    ${EndIf}
  FunctionEnd
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; Ensure no desktop shortcut is left behind even in passive/silent install modes
  Delete "$DESKTOP\${PRODUCTNAME}.lnk"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Cleanly remove Explorer context menu entry & optional file associations on uninstall
  DeleteRegKey HKCU "Software\Classes\*\shell\Enditor"
  DeleteRegKey HKCU "Software\Classes\Enditor.Document"
  DeleteRegKey HKCU "Software\Classes\Applications\${MAINBINARYNAME}.exe"
  DeleteRegKey HKCU "Software\Classes\Applications\Enditor.exe"
  DeleteRegKey HKCU "Software\Enditor"
  DeleteRegValue HKCU "Software\RegisteredApplications" "Enditor"

  !insertmacro ENDITOR_UNREGISTER_EXT ".txt"
  !insertmacro ENDITOR_UNREGISTER_EXT ".md"
  !insertmacro ENDITOR_UNREGISTER_EXT ".markdown"
  !insertmacro ENDITOR_UNREGISTER_EXT ".yaml"
  !insertmacro ENDITOR_UNREGISTER_EXT ".yml"
  !insertmacro ENDITOR_UNREGISTER_EXT ".json"
  !insertmacro ENDITOR_UNREGISTER_EXT ".toml"
  !insertmacro ENDITOR_UNREGISTER_EXT ".ini"
  !insertmacro ENDITOR_UNREGISTER_EXT ".conf"
  !insertmacro ENDITOR_UNREGISTER_EXT ".log"

  System::Call 'shell32.dll::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
