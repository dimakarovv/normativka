#!/usr/bin/env bash
# Нормативка.про — локальный запуск пилота
cd "$(dirname "$0")"

echo "=== Сервис конвертации DOCX→PDF (порт 8321) ==="
python3 server/convert.py &
CONV_PID=$!
sleep 2

echo "=== Веб-приложение (порт 8080) ==="
echo "Откройте http://localhost:8080"
python3 -m http.server 8080

kill $CONV_PID 2>/dev/null
