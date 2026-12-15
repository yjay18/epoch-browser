!define DOT_CLIENT "Software\Clients\StartMenuInternet\Epoch Browser"
!define DOT_CAPS "${DOT_CLIENT}\Capabilities"
!define DOT_URL "Software\Classes\EpochURL"
!define DOT_HTML "Software\Classes\EpochHTML"

!macro customInstall
  WriteRegStr HKCU "${DOT_CLIENT}" "" "Epoch Browser"
  WriteRegStr HKCU "${DOT_CLIENT}\shell\open\command" "" '$\"$INSTDIR\Epoch Browser.exe$\"'
  WriteRegStr HKCU "${DOT_CAPS}" "ApplicationName" "Epoch Browser"
  WriteRegStr HKCU "${DOT_CAPS}" "ApplicationDescription" "Epoch Browser"
  WriteRegStr HKCU "${DOT_CAPS}" "ApplicationIcon" '$\"$INSTDIR\Epoch Browser.exe$\",0'
  WriteRegStr HKCU "${DOT_CLIENT}\DefaultIcon" "" '$\"$INSTDIR\Epoch Browser.exe$\",0'
  WriteRegStr HKCU "${DOT_CAPS}\URLAssociations" "http" "EpochURL"
  WriteRegStr HKCU "${DOT_CAPS}\URLAssociations" "https" "EpochURL"
  WriteRegStr HKCU "${DOT_CAPS}\FileAssociations" ".html" "EpochHTML"
  WriteRegStr HKCU "${DOT_CAPS}\FileAssociations" ".htm" "EpochHTML"
  WriteRegStr HKCU "${DOT_URL}" "" "Epoch Browser web link"
  WriteRegStr HKCU "${DOT_URL}" "URL Protocol" ""
  WriteRegStr HKCU "${DOT_URL}\DefaultIcon" "" '$\"$INSTDIR\Epoch Browser.exe$\",0'
  WriteRegStr HKCU "${DOT_URL}\shell\open\command" "" '$\"$INSTDIR\Epoch Browser.exe$\" -- $\"%1$\"'
  WriteRegStr HKCU "${DOT_HTML}"  "" "Epoch Browser web document"
  WriteRegStr HKCU "${DOT_HTML}\DefaultIcon" "" '$\"$INSTDIR\Epoch Browser.exe$\",0'
  WriteRegStr HKCU "${DOT_HTML}\shell\open\command" "" '$\"$INSTDIR\Epoch Browser.exe$\" -- $\"%1$\"'
  WriteRegStr HKCU "Software\RegisteredApplications" "Epoch Browser" "${DOT_CAPS}"
!macroend

!macro customUnInstall
  DeleteRegValue HKCU "Software\RegisteredApplications" "Epoch Browser"
  DeleteRegKey HKCU "${DOT_CLIENT}"
  DeleteRegKey HKCU "${DOT_URL}"
  DeleteRegKey HKCU "${DOT_HTML}"
!macroend
