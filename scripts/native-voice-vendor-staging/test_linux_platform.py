import unittest

from check_linux_platform import require_ubuntu_2404


class LinuxPlatformTest(unittest.TestCase):
    def test_exact_ubuntu(self):
        for text in ('ID=ubuntu\nVERSION_ID="24.04"\n', "VERSION_ID=24.04\nID='ubuntu'\n"):
            with self.subTest(text=text):
                require_ubuntu_2404(text)

    def test_reject_other_or_ambiguous_platforms(self):
        for text in (
            'ID=debian\nVERSION_ID="13"\n',
            'ID=ubuntu\nVERSION_ID="22.04"\n',
            'ID=ubuntu\n',
            'VERSION_ID="24.04"\n',
            'ID=ubuntu\nID=ubuntu\nVERSION_ID="24.04"\n',
            'ID=ubuntu\nVERSION_ID="24.04"\nVERSION_ID="22.04"\n',
            'ID=ubuntu\nVERSION_ID="24.04" trailing\n',
        ):
            with self.subTest(text=text), self.assertRaises(ValueError):
                require_ubuntu_2404(text)


if __name__ == "__main__":
    unittest.main()
