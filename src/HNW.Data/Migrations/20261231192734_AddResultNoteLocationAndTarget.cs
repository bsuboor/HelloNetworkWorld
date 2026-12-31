using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace HNW.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddResultNoteLocationAndTarget : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "Location",
                table: "NetworkTestResults",
                type: "varchar(100)",
                maxLength: 100,
                nullable: false,
                defaultValue: "")
                .Annotation("MySql:CharSet", "utf8mb4");

            migrationBuilder.AddColumn<string>(
                name: "Note",
                table: "NetworkTestResults",
                type: "varchar(1000)",
                maxLength: 1000,
                nullable: true)
                .Annotation("MySql:CharSet", "utf8mb4");

            migrationBuilder.AddColumn<string>(
                name: "Target",
                table: "NetworkTestResults",
                type: "varchar(320)",
                maxLength: 320,
                nullable: false,
                defaultValue: "")
                .Annotation("MySql:CharSet", "utf8mb4");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "Location",
                table: "NetworkTestResults");

            migrationBuilder.DropColumn(
                name: "Note",
                table: "NetworkTestResults");

            migrationBuilder.DropColumn(
                name: "Target",
                table: "NetworkTestResults");
        }
    }
}
