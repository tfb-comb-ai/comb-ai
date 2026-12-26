


















import json
import sys


def rnd(c, p):
    return [rnd(x, p) for x in c] if isinstance(c[0], list) else [round(c[0], p), round(c[1], p)]


def us_states(src, out):
    with open(f"{src}/ne_50m_admin_1_states_provinces.geojson") as fh:
        d = json.load(fh)
    feats = []
    for f in d["features"]:
        p = f["properties"]
        if p["iso_a2"] != "US":
            continue
        g = f["geometry"]
        g["coordinates"] = rnd(g["coordinates"], 3)
        feats.append({"type": "Feature", "properties": {"name": p["name"], "code": p["postal"]}, "geometry": g})
    with open(f"{out}/us-states.geojson", "w") as fh:
        json.dump({"type": "FeatureCollection", "features": feats}, fh, separators=(",", ":"), ensure_ascii=False)


if __name__ == "__main__":
    us_states(sys.argv[1], sys.argv[2])
