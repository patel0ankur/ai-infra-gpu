FROM python:3.12-slim

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY indexer.py .

RUN useradd --uid 10001 --no-create-home appuser
USER 10001

# No EXPOSE: the indexer has no listening socket, it only calls S3, SQS, S3 Vectors and the embedder.
CMD ["python", "-u", "indexer.py"]
