// Opening the popup changes the badge, so a test can tell the popup ran with the chrome.action API.
chrome.action.setBadgeText({ text: 'ok' });
