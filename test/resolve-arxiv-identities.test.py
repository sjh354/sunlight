import importlib.util
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location('resolver', Path(__file__).parents[1] / 'scripts/resolve-arxiv-identities.py')
resolver = importlib.util.module_from_spec(spec)
spec.loader.exec_module(resolver)


class IdentityTest(unittest.TestCase):
    def test_only_one_matching_title_is_selected(self):
        row = {'title': 'A Model of Stars', 'arxiv_ids': ['a', 'b']}
        self.assertEqual(resolver.resolve(row, {'a': 'A Model of Stars', 'b': 'Another Model'})['verified_arxiv_id'], 'a')

    def test_multiple_matching_titles_are_not_merged(self):
        row = {'title': 'A Model of Stars', 'arxiv_ids': ['a', 'b']}
        result = resolver.resolve(row, {'a': 'A model of stars', 'b': 'A Model of Stars'})
        self.assertIsNone(result['verified_arxiv_id'])
        self.assertEqual(result['identity_status'], 'unresolved')

    def test_missing_or_different_title_is_not_selected(self):
        row = {'title': 'A Model of Stars', 'arxiv_ids': ['a']}
        self.assertIsNone(resolver.resolve(row, {})['verified_arxiv_id'])
        self.assertIsNone(resolver.resolve(row, {'a': 'A different title'})['verified_arxiv_id'])


if __name__ == '__main__':
    unittest.main()
