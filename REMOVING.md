# Removing Epoch Browser

Removing the app leaves your data in place, so a later install picks it up again. Delete the data too if you do not plan to come back. Deleting it cannot be undone.

Keep anything you want first. **Settings › Backup** backs up all profiles, with passwords if you include them, and exports bookmarks and history. Then choose **Quit Epoch Browser**. Closing the windows is not enough while background schedules are on.

## Mac

1. Move **Epoch Browser** from Applications to the Bin.
2. If you installed site apps, move `~/Applications/Epoch Apps` to the Bin too.
3. To delete your data, in Finder choose **Go › Go to Folder…** and move these to the Bin:

   | Location | What it holds |
   | --- | --- |
   | `~/Library/Application Support/Epoch Browser` | Profiles, history, chats, saved logins and settings |
   | `~/Library/Preferences/com.yuuv.epochbrowser.plist` | Window preferences kept by macOS |
   | `~/Library/LaunchAgents/com.yuuv.epochbrowser.schedules.plist` | The wake-up for background schedules, if there is one |
   | `~/.config/epoch` | Access tokens for outside agents, if you connected any |

4. In **Keychain Access**, search for `Epoch Browser Safe Storage` and delete it. It unlocks the saved logins and keys above, so they cannot be read again without it.

## Windows

1. In **Settings › Apps › Installed apps**, find **Epoch Browser** and choose **Uninstall**. This also removes Epoch from the default browser list. Choose another default browser if Windows asks.
2. To delete your data, press **Windows + R**, enter `%APPDATA%` and delete the `Epoch Browser` folder.
3. If you used background schedules, open **Task Scheduler** and delete any task called `Epoch Browser schedules` followed by your user name.

## Data from Dot

Epoch Browser was called Dot. On a Mac, Epoch copied Dot's data when it first opened and left the original alone. If you no longer need Dot, delete the app, `~/Library/Application Support/Dot`, `~/.config/dot` and the `Dot Safe Storage` keychain item in the same way.
