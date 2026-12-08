"""Read pg_restore SQL for the three object-bearing catalog tables."""
import re
import sys

objects = set()
column = None
tables = set()
for line in sys.stdin:
    row = line.rstrip("\n")
    if column is None:
        copy = re.fullmatch(r'COPY public\.(attachments|brand_assets|report_exports) \(([^)]+)\) FROM stdin;', row)
        if copy:
            tables.add(copy[1])
            column = copy[2].split(", ").index("object_key")
    elif row == r"\.":
        column = None
    else:
        key = row.split("\t")[column]
        if key == r"\N":
            continue
        if not re.fullmatch(r"[a-zA-Z0-9_-]+/[a-zA-Z0-9_-]+", key):
            raise ValueError("Invalid private object key in the database snapshot")
        objects.add(key)
if tables != {"attachments", "brand_assets", "report_exports"}:
    raise ValueError("Private file catalog is incomplete")
if column is not None:
    raise ValueError("Incomplete PostgreSQL COPY data")
for key in sorted(objects):
    print(key)
