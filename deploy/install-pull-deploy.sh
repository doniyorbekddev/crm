#!/usr/bin/env bash
# =====================================================================
# Pull deploy'ni serverga o'rnatadi: systemd service + timer (har 5 daqiqada deploy/pull-deploy.sh).
# Bir marta, server'da, loyiha papkasidan ishga tushiriladi:   ./deploy/install-pull-deploy.sh
# O'chirish:   sudo systemctl disable --now crm-pull-deploy.timer
# Vaqtincha to'xtatish (timer qoladi):   touch .deploy/pull-disabled
# =====================================================================
set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
RUN_USER="${RUN_USER:-$(id -un)}"

sudo tee /etc/systemd/system/crm-pull-deploy.service >/dev/null <<EOF
[Unit]
Description=CRM pull deploy (main + yashil CI -> deploy.sh)
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=oneshot
User=$RUN_USER
WorkingDirectory=$APP_DIR
ExecStart=/usr/bin/bash $APP_DIR/deploy/pull-deploy.sh
# Deploy (build + migratsiya) 30 daqiqagacha cho'zilishi mumkin
TimeoutStartSec=45min
Nice=5
EOF

sudo tee /etc/systemd/system/crm-pull-deploy.timer >/dev/null <<'EOF'
[Unit]
Description=CRM pull deploy — har 5 daqiqada

[Timer]
# Soat bo'yicha har 5 daqiqada (OnUnitActiveSec birinchi yurishsiz keyingi vaqtni hisoblamaydi)
OnCalendar=*:0/5
RandomizedDelaySec=30
Persistent=true

[Install]
WantedBy=timers.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now crm-pull-deploy.timer
systemctl list-timers crm-pull-deploy.timer --no-pager
echo "O'rnatildi. Jurnal: $APP_DIR/.deploy/pull-deploy.log"
