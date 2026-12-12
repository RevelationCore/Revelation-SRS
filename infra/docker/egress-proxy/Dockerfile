# The egress proxy (ADR-036 item 2): Debian stable's Squid, run as the
# unprivileged proxy user, with no cache. It holds no configuration of its own:
# squid.conf, the cluster ranges and the allow-lists are mounted from
# infra/k8s/base/egress-proxy/ (ConfigMaps in Kubernetes, bind mounts in the
# test), so the image never differs between deployments.
FROM debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0

RUN apt-get update \
 && apt-get install -y --no-install-recommends squid \
 && rm -rf /var/lib/apt/lists/* /etc/squid/conf.d \
 && squid -v | head -1

USER proxy
EXPOSE 3128 3129 3130 3131 3132
# -N: no daemon, so the container's process is Squid itself.
ENTRYPOINT ["squid", "-N", "-f", "/etc/squid/squid.conf"]
