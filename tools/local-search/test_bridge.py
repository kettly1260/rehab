import http.client
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

from rehab_local_search import API, STATUS, BridgeError, PreviewServer, public_payload, restricted_environment, run_worker, safe_output

class Unit(unittest.TestCase):
    def test_policy_inputs(self):
        self.assertEqual(public_payload(dict(engine="ddg-lite", query=" Public  keyword ", maxResults=2)),
                         dict(engine="ddg-lite", query="Public keyword", maxResults=2))
        for query in ("example@example.com", "https://example.com/path", "token: hidden", "x" * 161,
                      "x\nsecret", "CT report 1234567890", "\ud800"):
            with self.subTest(query=repr(query)), self.assertRaises(BridgeError):
                public_payload(dict(engine="ddg", query=query, maxResults=1))
        with self.assertRaises(BridgeError):
            public_payload(dict(engine="auto", query="Public words", maxResults=1))
        with self.assertRaises(BridgeError):
            public_payload(dict(engine="ddg", query="Public words", maxResults=True))

    def test_source_validation(self):
        url = "https://www.nasa.gov/example?x=1"
        valid = [{"url": url+"#fragment", "title": " A\n title ", "snippet": "A quote"},
                 {"url": url, "title": "Duplicate"},
                 {"url": "http://www.nasa.gov/"},
                 {"url": "https://example.com:100/"}, {"url": "https://foo:bar@www.nasa.gov/"},
                 {"url": "https://192.168.1.1/"}, {"url": "https://app.local/"},
                 {"url": "https://page.example.com/?token=do-not-disclose"},
                 {"url": "https://www.nasa.gov\\@example.com/"}]
        self.assertEqual(safe_output({"results": valid}, 5),
                         [{"url": url, "title": "A title", "snippet": "A quote"}])
        with self.assertRaises(BridgeError) as e:
            safe_output({"results": [], "code": "DSH_RATE_LIMITED"}, 5)
        self.assertEqual(e.exception.status, 429)

    def test_environment_and_worker(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as d:
            state=Path(d)
            code=state/"fixture.py"
            code.write_text("""
import sys,json,os
args=json.loads(sys.stdin.buffer.readline())
assert set(args)=={"engine","query","maxResults"}
assert args["engine"]=="ddg" and args["query"]=="NASA Apollo" and args["maxResults"]==2
assert "DUMMY_API_KEY" not in os.environ
print(json.dumps({"results":[{"url":"https://www.nasa.gov/", "title":"NASA","snippet":"Synthetic"}]}))
""")
            with patch.dict(os.environ, {"DUMMY_API_KEY":"not authorized"}):
                self.assertNotIn("DUMMY_API_KEY", restricted_environment(state))
                rows=run_worker(Path(sys.executable), code, state,
                                dict(engine="ddg",query="NASA Apollo",maxResults=2))
            self.assertEqual(rows[0]["title"],"NASA")

    def test_bounded_worker(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as d:
            state=Path(d)
            code=state/"overflow.py"
            code.write_text("import sys; sys.stdout.write('x'*90000)")
            payload=dict(engine="ddg",query="NASA Apollo",maxResults=2)
            with self.assertRaises(BridgeError) as e:
                run_worker(Path(sys.executable),code,state,payload)
            self.assertEqual(e.exception.code,"SEARCH_RESPONSE_TOO_LARGE")
            code.write_text("import time; time.sleep(4)")
            with patch("rehab_local_search.WORKER_TIMEOUT",0.3), self.assertRaises(BridgeError) as e:
                run_worker(Path(sys.executable),code,state,payload)
            self.assertEqual(e.exception.status,504)
            code.write_text("import sys; print('{\"results\":[],\"code\":\"DSH_RATE_LIMITED\"}');sys.exit(1)")
            with self.assertRaises(BridgeError) as e:
                run_worker(Path(sys.executable),code,state,payload)
            self.assertEqual((e.exception.status,e.exception.code),(429,"DSH_RATE_LIMITED"))

class Api(unittest.TestCase):
    def test_http_contract(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as d:
            state=Path(d)
            (state/"index.html").write_text("<title>Rehab Preview</title>")
            worker=state/"fake.js"; worker.write_text("// dummy worker marker")
            with PreviewServer(0,state,worker,Path(sys.executable),state) as s:
                runner=threading.Thread(target=s.serve_forever,daemon=True);runner.start()
                self.addCleanup(runner.join,2)
                def send(method,path,body=None,head=None):
                    c=http.client.HTTPConnection("127.0.0.1",s.server_port,timeout=2)
                    c.request(method,path,body,head or {})
                    resp=c.getresponse()
                    out,headers=resp.read(),dict(resp.getheaders())
                    c.close()
                    return resp.status,out,headers
                browser={"Sec-Fetch-Site":"same-origin"}
                same={**browser,"Origin":s.expected_origin,"Content-Type":"application/json"}
                payload=json.dumps({"engine":"bing","query":"NASA Apollo","maxResults":1})
                try:
                    self.assertEqual(send("GET","/")[0], 200)
                    code,body,headers=send("GET",STATUS,head=browser)
                    self.assertEqual((code,json.loads(body),headers["Cache-Control"]),(200,{"ready":True},"no-store"))
                    self.assertEqual(send("GET",STATUS)[0],403)
                    self.assertEqual(send("GET","/",head={"Host":"other.test"})[0],403)
                    self.assertEqual(send("POST",API,payload,{**same,"Origin":"https://other.test"})[0],403)
                    self.assertEqual(send("POST",API,payload,{**same,"Sec-Fetch-Site":"cross-site"})[0],403)
                    self.assertEqual(send("POST",API,payload,{**same,"Content-Type":"text/plain"})[0],415)
                    self.assertEqual(send("POST",API,"X"*2049,same)[0],413)
                    self.assertEqual(send("POST",API,'{"query":"x","query":"y","engine":"bing","maxResults":1}',same)[0],400)
                    self.assertEqual(send("POST",API+"?target=https://example.org",payload,same)[0],404)
                    self.assertEqual(send("OPTIONS",API,head=same)[0],405)
                    with patch.object(s,"search",return_value=[{"url":"https://www.nasa.gov/","title":"NASA","snippet":""}]) as call:
                        code,body,headers=send("POST",API,payload,same)
                        self.assertEqual((code,json.loads(body)["results"][0]["title"]), (200,"NASA"))
                        self.assertNotIn("Access-Control-Allow-Origin",headers)
                        self.assertEqual(call.call_args.args[0],dict(engine="bing",query="NASA Apollo",maxResults=1))
                    with patch.object(s,"search",side_effect=BridgeError("DSH_RATE_LIMITED",429)):
                        code,body,_=send("POST",API,payload,same)
                        self.assertEqual((code,json.loads(body)["code"]),(429,"DSH_RATE_LIMITED"))
                finally:
                    s.shutdown()
"'END OF FILE'"
if __name__=="__main__":
    unittest.main()
