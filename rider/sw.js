/* Station 시연용 서비스 워커 — 설치는 되고, 요청은 그대로 네트워크로 넘긴다. */
self.addEventListener('install', function(e){ self.skipWaiting(); });
self.addEventListener('activate', function(e){ e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', function(e){
  e.respondWith(fetch(e.request).catch(function(){ return Response.error(); }));
});
