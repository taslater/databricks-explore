"""Renaming, deleting (to a trash folder) and restoring saved canvases, and the detailed list the page's switcher uses."""
import copy

import pytest

from databricks_explore import app as app_module
from databricks_explore import canvases

BASE = {
    "version": 2, "name": "sk", "profile": None,
    "windows": [{"id": "a", "type": "shape", "shape": "rect", "label": "A",
                 "position": {"x": 0, "y": 0}, "size": {"w": 100, "h": 50}}],
    "edges": [],
}


def named(name, label="A"):
    c = copy.deepcopy(BASE)
    c["name"] = name
    c["windows"][0]["label"] = label
    return c


@pytest.fixture
def cdir(tmp_path, monkeypatch):
    d = tmp_path / "canvases"
    d.mkdir()
    monkeypatch.setattr(canvases, "CANVASES", d)
    return d


@pytest.fixture
def client(cdir):
    return app_module.app.test_client()


def test_rename_moves_the_file_the_name_inside_it_and_the_history(cdir):
    canvases.write_canvas(named("old"))
    canvases.write_canvas(named("old", "B"), by="agent", snapshot=True)
    assert canvases.rename_canvas("old", "new") == ("new", 3)
    assert canvases.list_canvases() == ["new"]
    assert canvases.load_canvas("new")["name"] == "new"
    assert canvases.load_canvas("new")["windows"][0]["label"] == "B"
    assert canvases.revision_info("new") == {"name": "new", "revision": 3, "by": "ui", "snapshots": 1}
    with pytest.raises(canvases.CanvasNotFound):
        canvases.revision_info("old")


def test_undo_after_a_rename_restores_the_content_under_the_new_name(cdir):
    canvases.write_canvas(named("old"))
    canvases.write_canvas(named("old", "B"), by="agent", snapshot=True)
    canvases.rename_canvas("old", "new")
    canvases.undo_canvas("new")
    assert canvases.list_canvases() == ["new"]
    assert canvases.load_canvas("new")["windows"][0]["label"] == "A"


def test_rename_refuses_a_taken_name_a_case_only_change_a_bad_name_and_the_same_name(cdir):
    canvases.write_canvas(named("a"))
    canvases.write_canvas(named("b"))
    for bad in ("B", "b", "x y", "", "a"):
        with pytest.raises(canvases.CanvasInvalid):
            canvases.rename_canvas("a", bad)
    with pytest.raises(canvases.CanvasInvalid):
        canvases.rename_canvas("a", "A")
    assert canvases.list_canvases() == ["a", "b"]
    with pytest.raises(canvases.CanvasNotFound):
        canvases.rename_canvas("nope", "c")


def test_delete_moves_to_the_trash_and_restore_puts_it_back(cdir):
    canvases.write_canvas(named("keep"))
    canvases.write_canvas(named("gone", "Z"))
    trash = canvases.delete_canvas("gone")
    assert canvases.list_canvases() == ["keep"]  # the trash folder is not listed
    assert (canvases.trash_dir() / trash).is_file()
    assert canvases.restore_canvas(trash) == ("gone", 2)
    assert canvases.load_canvas("gone")["windows"][0]["label"] == "Z"
    assert not (canvases.trash_dir() / trash).exists()


def test_restore_refuses_a_name_taken_again_and_a_path(cdir):
    canvases.write_canvas(named("c"))
    trash = canvases.delete_canvas("c")
    canvases.write_canvas(named("c", "new"))
    with pytest.raises(canvases.CanvasInvalid):
        canvases.restore_canvas(trash)
    assert (canvases.trash_dir() / trash).is_file()
    for bad in ("../x.json", "nope.json", "x"):
        with pytest.raises(canvases.CanvasNotFound):
            canvases.restore_canvas(bad)


def test_detail_list_has_names_and_modified_times(cdir):
    canvases.write_canvas(named("b"))
    canvases.write_canvas(named("a"))
    detail = canvases.list_canvas_details()
    assert [d["name"] for d in detail] == ["a", "b"]
    assert all(d["modified"].endswith("Z") and "T" in d["modified"] for d in detail)


def test_routes_rename_delete_restore_and_the_detail_list(client):
    client.post("/api/canvases", json=named("one"))
    client.post("/api/canvases", json=named("two"))
    assert client.get("/api/canvases").get_json() == ["one", "two"]
    assert [d["name"] for d in client.get("/api/canvases?detail=1").get_json()] == ["one", "two"]

    r = client.post("/api/canvases/one/rename", json={"new_name": "uno"})
    assert r.status_code == 200 and r.get_json() == {"renamed": "uno", "revision": 2}
    clash = client.post("/api/canvases/uno/rename", json={"new_name": "two"})
    assert clash.status_code == 400 and "already exists" in clash.get_json()["error"]
    assert client.post("/api/canvases/uno/rename", json={}).status_code == 400
    assert client.post("/api/canvases/zip/rename", json={"new_name": "q"}).status_code == 404

    d = client.delete("/api/canvases/uno")
    body = d.get_json()
    assert d.status_code == 200 and body["deleted"] == "uno"
    assert client.get("/api/canvases").get_json() == ["two"]
    assert client.delete("/api/canvases/uno").status_code == 404

    back = client.post("/api/canvases/restore", json={"trash": body["trash"]})
    assert back.status_code == 200 and back.get_json()["restored"] == "uno"
    assert client.get("/api/canvases").get_json() == ["two", "uno"]
    assert client.post("/api/canvases/restore", json={"trash": body["trash"]}).status_code == 404
    assert client.post("/api/canvases/restore", json={}).status_code == 400
