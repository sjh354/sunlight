import importlib.util
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location('resolver_doi', Path(__file__).parents[1] / 'scripts/resolve-arxiv-doi.py')
resolver = importlib.util.module_from_spec(spec)
spec.loader.exec_module(resolver)


class DoiTest(unittest.TestCase):
    def test_single_doi_match_and_ambiguity(self):
        rows = [
            {'openalex_id':'W1','doi':'https://doi.org/10.1/ABC','arxiv_ids':['a'], 'verified_arxiv_id':None},
            {'openalex_id':'W2','doi':'10.1/def','arxiv_ids':['b','c'], 'verified_arxiv_id':None},
            {'openalex_id':'W3','doi':'10.1/x','arxiv_ids':['d'], 'verified_arxiv_id':'d'},
            {'openalex_id':'W4','doi':'10.1/x','arxiv_ids':['d'], 'verified_arxiv_id':None},
        ]
        result = resolver.apply_matches(rows, {'a':'10.1/abc','b':'10.1/def','c':'10.1/def','d':'10.1/x'})
        self.assertEqual(result[0]['verified_arxiv_id'], 'a')
        self.assertEqual(result[0]['identity_status'], 'verified_doi')
        self.assertIsNone(result[1]['verified_arxiv_id'])
        self.assertIsNone(result[3]['verified_arxiv_id'])


if __name__ == '__main__':
    unittest.main()
