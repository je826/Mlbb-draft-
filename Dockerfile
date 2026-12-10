FROM python:3.11-slim

ENV PYTHONUNBUFFERED=1
WORKDIR /app

COPY bot.py /app/bot.py
COPY rental-bot /app/rental-bot

CMD ["python3", "/app/bot.py"]
