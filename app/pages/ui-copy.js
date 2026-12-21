// Presentation for status/error prose only. Do not apply to page, model, plugin or user content.
(function(root){
  'use strict';
  function sentence(text){
    if(typeof text!=='string')return text;
    const [,prefix,body]=/^(\s*(?:✓\s*)?)([\s\S]*)$/.exec(text);
    if(/^(?:https?:\/\/|(?:epoch|dot(?:-plugin)?):\/\/|[/@]|[a-z0-9]+[-_./:@][a-z0-9_./:@-]+(?:\s|$))/i.test(body))return text;
    return prefix+body.replace(/^[a-z]/,letter=>letter.toUpperCase());
  }
  const toolWords = {
    devtools_console: 'Console', devtools_network: 'Network', devtools_inspect: 'Inspect', devtools_eval: 'Run code', devtools_cdp: 'DevTools',
    read_page: 'Reading the page', view_page: 'Looking at the page', screenshot: 'Taking a page snapshot',
    navigate: 'Opening the page', search: 'Searching the web', new_tab: 'Opening a background tab', open_tab: 'Opening a tab',
    click: 'Clicking', type: 'Typing into', hover: 'Pointing at', press: 'Pressing', scroll: 'Scrolling', wait: 'Waiting', login: 'Signing in to', request_takeover: 'Waiting for you', use_background: 'Asking to work in background tabs',
    install_extension: 'Adding an extension', change_look: 'Changing the appearance', dashboard: 'Opening a dashboard', settings: 'Opening Settings',
    list_tabs: 'Listing your tabs', close_tabs: 'Closing tabs', group_tabs: 'Grouping tabs', ungroup_tabs: 'Ungrouping tabs', close_group: 'Closing a tab group',
    use_skill: 'Learning how to help', skill_call: 'Working on your task', computed_widget: 'Building a calculated widget',
    create_dashboard: 'Creating a dashboard', create_widget: 'Creating a widget', create_widget_type: 'Creating a widget type', edit_dashboard: 'Updating the dashboard',
    apply: 'Applying changes', bookmarks: 'Reading bookmarks', context: 'Reading context', export: 'Exporting files', files: 'Listing files',
    get: 'Reading settings', history: 'Searching history', index: 'Listing available tools', inspect: 'Inspecting the page', list: 'Listing items',
    network: 'Checking network access', read: 'Reading a file', reader: 'Opening reader mode', refresh: 'Refreshing', request: 'Requesting data',
    run: 'Running your task', set: 'Updating settings', translate: 'Translating the page', write: 'Writing a file',
    switch_tab: 'Switching tabs', show_tabs: 'Showing tabs here',
    set_widget_design: 'Designing the widget', set_dashboard_design: 'Designing the dashboard'
  };
  function toolStatus(text) {
    if (typeof text !== 'string') return text;
    const [name, ...detail] = text.split(' · '), tool = name === 'ghost_read' ? 'read_page' : name.replace(/^ghost_/, '');
    if (toolWords[tool]) return toolWords[tool] + (detail.length ? ' · ' + detail.join(' · ') : '');
    // External tools can add new names; never display their machine identifier as prose.
    if (/^[a-z]+(?:_[a-z0-9]+)+$/.test(name)) return 'Working on your task';
    return sentence(text);
  }
  const RELEASE_LABEL = 'alpha';
  function versionLabel(version) {
    if (typeof version !== 'string' || !version.trim()) return '';
    const v = version.trim();
    return RELEASE_LABEL ? v + ' ' + RELEASE_LABEL : v;
  }
  const api={sentence,toolStatus,toolWords,RELEASE_LABEL,versionLabel};
  if(typeof module!=='undefined')module.exports=api;else root.EpochCopy=api;
})(typeof globalThis!=='undefined'?globalThis:this);
