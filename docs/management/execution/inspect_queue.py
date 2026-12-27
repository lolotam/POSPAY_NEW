"""Read-only queue inspection. Never changes status or assigns a task."""
import argparse, json
from bridge import Bridge
from prepare import ROLES

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("role", choices=ROLES)
    parser.add_argument("--package")
    parser.add_argument("--id")
    args=parser.parse_args()
    reader=Bridge(args.role)
    if args.id:
        print(json.dumps(reader.call("task_context",{"id":args.id}),ensure_ascii=False,indent=2))
        return
    for key in reader.data["roles"][args.role]["queue"]:
        t=reader.data["units"][key]
        if not args.package or args.package==t["packageId"]:
            print(key,t["status"],t["objective"])
if __name__=="__main__":
    main()
