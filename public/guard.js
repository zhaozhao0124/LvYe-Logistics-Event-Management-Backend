'use strict';

/**
 * 页面保护：屏蔽右键菜单、禁止拖拽图片。
 * 输入框 / 文本域 / 可编辑区域保留右键，方便粘贴。
 */
(function guard() {
  document.addEventListener('contextmenu', (event) => {
    const target = event.target;
    if (target && typeof target.closest === 'function'
      && target.closest('input, textarea, [contenteditable="true"]')) {
      return;
    }
    event.preventDefault();
  }, true);

  document.addEventListener('dragstart', (event) => {
    if (event.target && event.target.tagName === 'IMG') {
      event.preventDefault();
    }
  }, true);
})();
