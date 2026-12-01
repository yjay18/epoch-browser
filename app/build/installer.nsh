!define DOT_CLIENT "Software\Clients\StartMenuInternet\Dot"
!define DOT_CAPS "${DOT_CLIENT}\Capabilities"
!define DOT_URL "Software\Classes\DotURL"
!define DOT_HTML "Software\Classes\DotHTML"

!macro customInstall
  WriteRegStr HKCU "${DOT_CLIENT}" "" "Dot"
  WriteRegStr HKCU "${DOT_CLIENT}\shell\open\command" "" '$\"$INSTDIR\Dot.exe$\"'
  WriteRegStr HKCU "${DOT_CAPS}" "ApplicationName" "Dot"
  WriteRegStr HKCU "${DOT_CAPS}" "ApplicationDescription" "Dot browser"
  WriteRegStr HKCU "${DOT_CAPS}" "ApplicationIcon" '$\"$INSTDIR\Dot.exe$\",0'
  WriteRegStr HKCU "${DOT_CLIENT}\DefaultIcon" "" '$\"$INSTDIR\Dot.exe$\",0'
  WriteRegStr HKCU "${DOT_CAPS}\URLAssociations" "http" "DotURL"
  WriteRegStr HKCU "${DOT_CAPS}\URLAssociations" "https" "DotURL"
  WriteRegStr HKCU "${DOT_CAPS}\FileAssociations" ".html" "DotHTML"
  WriteRegStr HKCU "${DOT_CAPS}\FileAssociations" ".htm" "DotHTML"
  WriteRegStr HKCU "${DOT_URL}" "" "Dot web link"
  WriteRegStr HKCU "${DOT_URL}" "URL Protocol" ""
  WriteRegStr HKCU "${DOT_URL}\DefaultIcon" "" '$\"$INSTDIR\Dot.exe$\",0'
  WriteRegStr HKCU "${DOT_URL}\shell\open\command" "" '$\"$INSTDIR\Dot.exe$\" -- $\"%1$\"'
  WriteRegStr HKCU "${DOT_HTML}"  "" "Dot web document"
  WriteRegStr HKCU "${DOT_HTML}\DefaultIcon" "" '$\"$INSTDIR\Dot.exe$\",0'
  WriteRegStr HKCU "${DOT_HTML}\shell\open\command" "" '$\"$INSTDIR\Dot.exe$\" -- $\"%1$\"'
  WriteRegStr HKCU "Software\RegisteredApplications" "Dot" "${DOT_CAPS}"
!macroend

!macro customUnInstall
  DeleteRegValue HKCU "Software\RegisteredApplications" "Dot"
  DeleteRegKey HKCU "${DOT_CLIENT}"
  DeleteRegKey HKCU "${DOT_URL}"
  DeleteRegKey HKCU "${DOT_HTML}"
!macroend
