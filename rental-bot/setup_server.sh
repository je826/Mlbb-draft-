#!/usr/bin/env bash
set -e

echo "=================================================="
echo " 🚀 Автозапуск бота @Velo_tlt_bot (24/7)          "
echo "=================================================="

apt-get update -y
apt-get install -y python3 python3-pip unzip tmux

cd "$(dirname "$0")"

pip3 install -r requirements.txt --break-system-packages 2>/dev/null || pip3 install -r requirements.txt

WORK_DIR="$(pwd)"
cat >/etc/systemd/system/rental-bot.service <<EOF
[Unit]
Description=Hualu H9 Telegram Rental Bot (@Velo_tlt_bot)
After=network.target

[Service]
Type=simple
WorkingDirectory=${WORK_DIR}
ExecStart=/usr/bin/python3 ${WORK_DIR}/rental_bot.py
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable rental-bot
systemctl restart rental-bot

echo ""
echo "✅ ГОТОВО! Ваш бот @Velo_tlt_bot уже работает 24/7!"
echo "👉 Прямо сейчас откройте в Telegram @Velo_tlt_bot и отправьте ему слово: /admin"
echo "   Бот автоматически привяжет вас как единственного владельца!"
