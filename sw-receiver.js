/* sw-receiver.js — Service Worker สำหรับติดตั้งหน้ารับเสียงประกาศเป็นแอป PWA บน Chrome / Edge */
self.addEventListener('install', function () {
  self.skipWaiting();
});
self.addEventListener('activate', function (event) {
  event.waitUntil(self.clients.claim());
});
self.addEventListener('fetch', function (event) {
  if (event.request.method !== 'GET') return;
  event.respondWith(fetch(event.request));
});
