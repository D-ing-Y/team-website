server_tokens off;
absolute_redirect off;
proxy_http_version 1.1;
proxy_set_header Host $http_host;
proxy_set_header X-Forwarded-Proto $scheme;
# 临时登录凭据只信任网关实际连接来源，替换客户端自带的同名头。
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
proxy_set_header Upgrade $http_upgrade;
proxy_set_header Connection $connection_upgrade;
proxy_read_timeout 120s;
client_max_body_size 6m;

location ~* ^/api/admin/(session|activate|password)/?$ {
    limit_req zone=editor_login burst=8 nodelay;
    limit_req_status 429;
    set $api backend:3000;
    proxy_pass http://$api;
}
location /api/ {
    set $api backend:3000;
    proxy_pass http://$api;
}
location = /admin { return 308 /admin/; }
location /admin/ {
    add_header X-Frame-Options DENY always;
    add_header X-Robots-Tag "noindex, nofollow" always;
    # Keep the origin for same-site editor writes, without sending the editor URL off-site.
    add_header Referrer-Policy same-origin always;
    add_header X-Content-Type-Options nosniff always;
    add_header Cache-Control "no-store" always;
    set $workspace admin:5173;
    proxy_pass http://$workspace;
}
location / {
    set $website frontend:3000;
    proxy_buffering off;
    proxy_pass http://$website;
}
