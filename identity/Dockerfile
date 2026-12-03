FROM quay.io/keycloak/keycloak:26.8.2

ENV KC_DB=dev-file \
    KC_CACHE=local \
    KC_HEALTH_ENABLED=true
RUN /opt/keycloak/bin/kc.sh build

COPY --chown=1000:0 ratty-raccoon-realm.json /opt/keycloak/data/import/
CMD ["start", "--optimized", "--http-enabled=true", "--hostname=http://localhost:8085", "--import-realm"]
