/** The site footer: the copyright line only. Navigation lives in the nav bar, the developer links in its Developer menu. */
export default function Footer() {
  const currentYear = new Date().getFullYear();

  return (
    <footer className="border-t border-border py-6 mt-8">
      <p className="container mx-auto px-4 text-center text-sm text-muted-foreground">
        &copy; {currentYear} Curl Craft Assured
      </p>
    </footer>
  );
}
