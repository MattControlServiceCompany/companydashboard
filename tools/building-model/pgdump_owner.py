"""Loads the ONE owner of the PostgreSQL custom dump reader (class PgDump) from the CompanyHub tool
tools/webctrl-backup-pack.py. No second reader is written here."""
import importlib.util, os

OWNER = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "webctrl-backup-pack.py")


def load(path=OWNER):
    if not os.path.isfile(path):
        raise SystemExit("STOP: the owner of PgDump is not at %s" % path)
    spec = importlib.util.spec_from_file_location("webctrl_backup_pack", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod
