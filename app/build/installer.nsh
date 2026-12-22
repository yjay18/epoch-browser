!define EPOCH_CLIENT "Software\Clients\StartMenuInternet\Epoch Browser"
!define EPOCH_CAPS "${EPOCH_CLIENT}\Capabilities"
!define EPOCH_URL "Software\Classes\EpochURL"
!define EPOCH_HTML "Software\Classes\EpochHTML"

!macro customInstall
  WriteRegStr HKCU "${EPOCH_CLIENT}" "" "Epoch Browser"
  WriteRegStr HKCU "${EPOCH_CLIENT}\shell\open\command" "" '$\"$INSTDIR\Epoch Browser.exe$\"'
  WriteRegStr HKCU "${EPOCH_CAPS}" "ApplicationName" "Epoch Browser"
  WriteRegStr HKCU "${EPOCH_CAPS}" "ApplicationDescription" "Epoch Browser"
  WriteRegStr HKCU "${EPOCH_CAPS}" "ApplicationIcon" '$\"$INSTDIR\Epoch Browser.exe$\",0'
  WriteRegStr HKCU "${EPOCH_CLIENT}\DefaultIcon" "" '$\"$INSTDIR\Epoch Browser.exe$\",0'
  WriteRegStr HKCU "${EPOCH_CAPS}\URLAssociations" "http" "EpochURL"
  WriteRegStr HKCU "${EPOCH_CAPS}\URLAssociations" "https" "EpochURL"
  WriteRegStr HKCU "${EPOCH_CAPS}\FileAssociations" ".html" "EpochHTML"
  WriteRegStr HKCU "${EPOCH_CAPS}\FileAssociations" ".htm" "EpochHTML"
  WriteRegStr HKCU "${EPOCH_URL}" "" "Epoch Browser web link"
  WriteRegStr HKCU "${EPOCH_URL}" "URL Protocol" ""
  WriteRegStr HKCU "${EPOCH_URL}\DefaultIcon" "" '$\"$INSTDIR\Epoch Browser.exe$\",0'
  WriteRegStr HKCU "${EPOCH_URL}\shell\open\command" "" '$\"$INSTDIR\Epoch Browser.exe$\" -- $\"%1$\"'
  WriteRegStr HKCU "${EPOCH_HTML}"  "" "Epoch Browser web document"
  WriteRegStr HKCU "${EPOCH_HTML}\DefaultIcon" "" '$\"$INSTDIR\Epoch Browser.exe$\",0'
  WriteRegStr HKCU "${EPOCH_HTML}\shell\open\command" "" '$\"$INSTDIR\Epoch Browser.exe$\" -- $\"%1$\"'
  WriteRegStr HKCU "Software\RegisteredApplications" "Epoch Browser" "${EPOCH_CAPS}"
!macroend

!macro customUnInstall
  DeleteRegValue HKCU "Software\RegisteredApplications" "Epoch Browser"
  DeleteRegKey HKCU "${EPOCH_CLIENT}"
  DeleteRegKey HKCU "${EPOCH_URL}"
  DeleteRegKey HKCU "${EPOCH_HTML}"
  ; electron-builder leaves a copy of the installer here for an updater Epoch does not use
  RMDir /r "$LOCALAPPDATA\epoch-browser-updater"
!macroend
