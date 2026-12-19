// 两个工作区沿用各自的菜单和样式，只在当前入口加载所需的页面。
if (/^\/admin\/(dashboard|mentions|brands|sentiment|citations|geo|publication)\/?$/.test(location.pathname)) {
  void import('./geo/Workbench');
} else {
  void import('./main');
}
