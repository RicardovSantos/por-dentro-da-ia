FROM nginx:1.28-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY index.html *.js estilo.css /usr/share/nginx/html/
COPY gravacoes /usr/share/nginx/html/gravacoes
COPY modelo /usr/share/nginx/html/modelo
